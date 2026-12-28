
package com.campushub.backend.notes;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface NoteRepository extends JpaRepository<Note, Long> {

    Optional<Note> findByUserId(Long userId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(value = """
            INSERT INTO notes (user_id, content)
            VALUES (:userId, :content)
            ON DUPLICATE KEY UPDATE content = :content
            """, nativeQuery = true)
    int upsertNote(
            @Param("userId") Long userId,
            @Param("content") String content
    );
}
