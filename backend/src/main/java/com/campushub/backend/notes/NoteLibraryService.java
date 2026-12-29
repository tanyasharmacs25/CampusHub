package com.campushub.backend.notes;

import com.campushub.backend.user.UserRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * A bounded, per-user notebook collection. Saving a whole collection is atomic
 * and uses compare-and-swap revision numbers to prevent silent lost updates.
 * The existing notes table and API are deliberately unchanged.
 */
@Service
public class NoteLibraryService {
    public record StudyNote(String id, String title, String content, String updatedAt) {}
    public record Notebook(String id, String name, List<StudyNote> notes) {}
    public record Library(Long revision, List<Notebook> notebooks) {}
    private record Stored(long revision, String json) {}

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final UserRepository users;

    public NoteLibraryService(JdbcTemplate jdbc, ObjectMapper mapper, UserRepository users) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.users = users;
    }

    private Long userId(String email) {
        if (email == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return users.findByEmail(email)
            .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED))
            .getId();
    }

    @Transactional(readOnly = true)
    public Library get(String email) {
        Long id = userId(email);
        List<Stored> rows = jdbc.query(
            "SELECT revision, library_json FROM note_libraries WHERE user_id = ?",
            (rs, index) -> new Stored(rs.getLong("revision"), rs.getString("library_json")), id);
        if (rows.isEmpty()) return new Library(0L, List.of());
        Stored row = rows.get(0);
        try {
            List<Notebook> notebooks = mapper.readValue(row.json(), new TypeReference<List<Notebook>>() {});
            return new Library(row.revision(), notebooks);
        } catch (JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.INTERNAL_SERVER_ERROR, "Unable to read note library");
        }
    }

    @Transactional
    public Library save(String email, Library submitted) {
        Long id = userId(email);
        validate(submitted);
        String json;
        try {
            json = mapper.writeValueAsString(submitted.notebooks());
        } catch (JsonProcessingException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid note library");
        }
        if (json.getBytes(StandardCharsets.UTF_8).length > 1_000_000)
            throw bad("Your note library is too large.");

        // Initialize only if missing; never overwrite an existing user's data.
        jdbc.update("INSERT INTO note_libraries (user_id, revision, library_json) VALUES (?, 0, '[]') "
            + "ON DUPLICATE KEY UPDATE user_id = user_id", id);

        // Each save must start from the latest revision, even across devices.
        int changed = jdbc.update(
            "UPDATE note_libraries SET library_json = ?, revision = revision + 1 "
                + "WHERE user_id = ? AND revision = ?",
            json, id, submitted.revision());
        if (changed != 1)
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Note library changed on another device");
        return new Library(submitted.revision() + 1, submitted.notebooks());
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static boolean validId(String id) {
        if (id == null || id.length() != 36) return false;
        try { return UUID.fromString(id).toString().equals(id); }
        catch (IllegalArgumentException e) { return false; }
    }

    private static boolean validName(String value, int max) {
        return value != null && !value.isBlank() && value.length() <= max;
    }

    private static boolean validDate(String value) {
        if (value == null || value.length() > 40) return false;
        try { Instant.parse(value); return true; }
        catch (RuntimeException e) { return false; }
    }

    private static void validate(Library library) {
        if (library == null || library.revision() == null || library.revision() < 0
                || library.revision() >= 9_007_199_254_740_000L
                || library.notebooks() == null || library.notebooks().size() > 50)
            throw bad("Invalid note library; maximum 50 notebooks.");
        Set<String> notebookIds = new HashSet<>();
        Set<String> noteIds = new HashSet<>();
        int count = 0;
        for (Notebook notebook : library.notebooks()) {
            if (notebook == null || !validId(notebook.id()) || !notebookIds.add(notebook.id())
                    || !validName(notebook.name(), 80) || notebook.notes() == null)
                throw bad("Invalid notebook.");
            for (StudyNote note : notebook.notes()) {
                if (++count > 250 || note == null || !validId(note.id()) || !noteIds.add(note.id())
                        || !validName(note.title(), 120) || note.content() == null
                        || note.content().length() > 20_000 || !validDate(note.updatedAt()))
                    throw bad("Invalid note; maximum 250 notes and 20,000 characters per note.");
            }
        }
    }
}
