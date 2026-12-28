
package com.campushub.backend.notes;

import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
public class NoteService {

    private final NoteRepository noteRepository;
    private final UserRepository userRepository;

    public NoteService(
            NoteRepository noteRepository,
            UserRepository userRepository) {

        this.noteRepository = noteRepository;
        this.userRepository = userRepository;
    }

    private Long getUserId(String email) {
        return userRepository.findByEmail(email)
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.UNAUTHORIZED))
                .getId();
    }

    @Transactional(readOnly = true)
    public Note getNote(String email) {

        Long userId = getUserId(email);

        return noteRepository.findByUserId(userId)
                .orElseGet(() -> {
                    Note note = new Note(null, "");
                    note.setUserId(userId);
                    return note;
                });
    }

    @Transactional
    public Note updateNote(String content, String email) {

        Long userId = getUserId(email);

        String safeContent = content == null ? "" : content;

        noteRepository.upsertNote(userId, safeContent);

        return noteRepository.findByUserId(userId)
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.INTERNAL_SERVER_ERROR,
                                "Unable to save note"));
    }
}
