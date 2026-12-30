FROM maven:3.9-eclipse-temurin-21 AS build

WORKDIR /app

COPY pom.xml .
COPY src ./src

RUN mvn -B clean package -DskipTests

FROM eclipse-temurin:21-jre

WORKDIR /app

COPY --from=build /app/target/campushub-backend-0.0.1-SNAPSHOT.jar app.jar

USER 10001:10001

EXPOSE 8080

# Prefer faster JIT warm-up on constrained, low-traffic free instances.
# Override JAVA_TOOL_OPTIONS at deployment time if sustained throughput matters.
ENV JAVA_TOOL_OPTIONS="-XX:TieredStopAtLevel=1"

ENTRYPOINT ["java", "-jar", "app.jar"]
