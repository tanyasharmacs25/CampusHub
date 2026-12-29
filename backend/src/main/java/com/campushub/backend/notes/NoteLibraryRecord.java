package com.campushub.backend.notes;

import jakarta.persistence.*;

@Entity
@Table(name = "note_libraries")
public class NoteLibraryRecord {

    @Id
    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(nullable = false)
    private Long revision = 0L;

    @Column(name = "library_json",
            nullable = false,
            columnDefinition = "LONGTEXT")
    private String libraryJson = "[]";

    public NoteLibraryRecord() {
    }
}
