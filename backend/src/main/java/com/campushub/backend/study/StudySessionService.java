
package com.campushub.backend.study;

import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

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

        session.setId(null);
        session.setUserId(getUserId(email));

        return repository.save(session);
    }

    @Transactional
    public StudySession update(
            Long id, StudySession session,
            String email) {

        StudySession existing = getById(id, email);

        existing.setSubject(session.getSubject());
        existing.setDate(session.getDate());
        existing.setTime(session.getTime());
        existing.setDuration(session.getDuration());
        existing.setCompleted(session.isCompleted());

        return repository.save(existing);
    }

    @Transactional
    public void delete(Long id, String email) {
        StudySession session = getById(id, email);
        repository.delete(session);
    }
}
