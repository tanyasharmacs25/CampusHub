package com.campushub.backend.notes;

import java.security.Principal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/notes/library")
public class NoteLibraryController {
    private final NoteLibraryService service;

    public NoteLibraryController(NoteLibraryService service) {
        this.service = service;
    }

    @GetMapping
    public NoteLibraryService.Library get(Principal principal) {
        return service.get(principal.getName());
    }

    @PutMapping
    public NoteLibraryService.Library save(
            @RequestBody NoteLibraryService.Library library, Principal principal) {
        return service.save(principal.getName(), library);
    }
}
