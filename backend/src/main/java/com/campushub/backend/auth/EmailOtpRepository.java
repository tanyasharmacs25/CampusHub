package com.campushub.backend.auth;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;

import java.util.Optional;

@Repository
public interface EmailOtpRepository
        extends JpaRepository<EmailOtp, String> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from EmailOtp e where e.email = :email")
    Optional<EmailOtp> findForUpdate(@Param("email") String email);
}
