
package com.campushub.backend.study;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface StudySessionRepository
        extends JpaRepository<StudySession, Long> {

    List<StudySession> findByUserIdOrderByIdAsc(
            Long userId);

    Optional<StudySession> findByIdAndUserId(
            Long id, Long userId);
}
