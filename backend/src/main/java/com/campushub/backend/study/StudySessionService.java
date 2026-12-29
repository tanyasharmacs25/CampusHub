
package com.campushub.backend.study;

import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.DateTimeException;

@Service
public class StudySessionService {

    private final StudySessionRepository repository;
    private final UserRepository userRepository;

    public StudySessionService(
            StudySessionRepository repository,
            UserRepository userRepository) {

        this.repository = repository;
        this.userRepository = userRepository;
    }

    private Long getUserId(String email) {
        return userRepository.findByEmail(email)
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.UNAUTHORIZED))
                .getId();
    }

    public List<StudySession> getAll(String email) {
        return repository.findByUserIdOrderByIdAsc(
                getUserId(email));
    }

    public StudySession getById(Long id, String email) {
        return repository.findByIdAndUserId(
                        id, getUserId(email))
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.NOT_FOUND,
                                "Study session not found"));
    }

    @Transactional
    public StudySession create(
            StudySession session, String email) {

        validateSession(session);
        session.setId(null);
        session.setUserId(getUserId(email));

        return repository.save(session);
    }

    @Transactional
    public StudySession update(
            Long id, StudySession session,
            String email) {

        StudySession existing = getById(id, email);
        validateSession(session);

        existing.setSubject(session.getSubject());
        existing.setDate(session.getDate());
        existing.setTime(session.getTime());
        existing.setDuration(session.getDuration());
        existing.setCompleted(session.isCompleted());

        return repository.save(existing);
    }

    private void validateSession(StudySession session) {
        String subject = session.getSubject();
        if (subject == null || subject.isBlank() || subject.trim().length() > 80 ||
                session.getDuration() <= 0 || session.getDuration() > 1440 ||
                session.getDate() == null || !session.getDate().matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") ||
                session.getTime() == null || !session.getTime().matches("[0-9]{2}:[0-9]{2}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid study session");
        }
        try {
            LocalDate date = LocalDate.parse(session.getDate());
            LocalTime.parse(session.getTime());
            if (date.getYear() < 1000) throw new DateTimeException("Invalid year");
        } catch (DateTimeException ex) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid study date or time");
        }
        session.setSubject(subject.trim());
    }

    @Transactional
    public void delete(Long id, String email) {
        StudySession session = getById(id, email);
        repository.delete(session);
    }
}

