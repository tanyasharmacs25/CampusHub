
package com.campushub.backend.notes;

import org.springframework.web.bind.annotation.*;

import java.security.Principal;

@RestController
@RequestMapping("/api/notes")
@CrossOrigin(origins = "*")
public class NoteController {

    private final NoteService service;

    public NoteController(NoteService service) {
        this.service = service;
    }

    @GetMapping
    public Note getNote(Principal principal) {

        return service.getNote(principal.getName());
    }

    @PutMapping
    public Note updateNote(
            @RequestBody Note note,
            Principal principal) {

        return service.updateNote(
                note.getContent(),
                principal.getName());
    }
}
