# CampusHub - Student Productivity Workspace

CampusHub is a full-stack web application designed to help students organize their academic tasks, plan study sessions, manage notes, and track productivity.

## Live Demo

https://campushub-frontend-one.vercel.app

## Features

- User registration and login
- JWT-based authentication
- Personal student dashboard
- Task management
- Task priorities, search and filters
- Study session planner
- Notes management
- Productivity analytics
- Dark and light modes
- Responsive user interface
- Data import and export

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Java 21, Spring Boot |
| Database | TiDB Cloud (MySQL compatible) |
| Security | Spring Security, JWT, BCrypt |
| ORM | Spring Data JPA, Hibernate |
| Build Tool | Maven |
| Containerization | Docker |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |
| Version Control | Git and GitHub |

## System Architecture

Browser -> Vercel Frontend -> Spring Boot REST API -> TiDB Cloud Database

## Project Structure

    CampusHub/
    |-- frontend/
    |   |-- index.html
    |   |-- style.css
    |   |-- script.js
    |-- backend/
    |   |-- src/
    |   |-- pom.xml
    |   |-- Dockerfile
    |-- .gitignore
    |-- README.md

## Environment Variables

Configure the following variables on the backend:

- DB_URL
- DB_USERNAME
- DB_PASSWORD
- JWT_SECRET

Never commit database passwords or JWT secrets.

## Deployment

- Frontend: Vercel
- Backend: Render
- Database: TiDB Cloud

The free backend instance may take extra time to respond after inactivity.

## Project Purpose

This project demonstrates full-stack development, REST API integration, database management, authentication and cloud deployment.

## Project Status

Deployed and under final feature testing.
