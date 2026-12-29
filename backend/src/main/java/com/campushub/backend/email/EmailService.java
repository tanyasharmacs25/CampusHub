package com.campushub.backend.email;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

@Service
public class EmailService {

    private final JavaMailSender mailSender;

    @Value("${spring.mail.username}")
    private String senderEmail;

    public EmailService(JavaMailSender mailSender) {
        this.mailSender = mailSender;
    }

    public void sendEmail(
            String to,
            String subject,
            String body) {

        SimpleMailMessage message = new SimpleMailMessage();

        message.setFrom(senderEmail);
        message.setTo(to);
        message.setSubject(subject);
        message.setText(body);

        mailSender.send(message);
    }

    public void sendOtpEmail(String to, String otp) {

        String subject = "CampusHub - Email Verification";

        String body = """
                Welcome to CampusHub!

                Your email verification code is: %s

                This code is valid for 5 minutes.

                Do not share this code with anyone.

                If you did not request this code,
                you can ignore this email.

                Regards,
                CampusHub Team
                """.formatted(otp);

        sendEmail(to, subject, body);
    }

    public void sendReminderEmail(
            String to,
            String title,
            String scheduledTime) {

        String subject = "CampusHub - Upcoming Reminder";

        String body = """
                Hello!

                You have an upcoming activity.

                Activity: %s
                Scheduled time: %s

                Open CampusHub to view your planner.

                Regards,
                CampusHub Team
                """.formatted(title, scheduledTime);

        sendEmail(to, subject, body);
    }

    public void sendWelcomeEmail(String to, String name) {

        String subject = "Welcome to CampusHub!";

        String body = """
                Hello %s,

                Your CampusHub account has been verified.

                You can now manage your tasks, study
                sessions and notes in one place.

                Happy learning!

                Regards,
                CampusHub Team
                """.formatted(name);

        sendEmail(to, subject, body);
    }
}
