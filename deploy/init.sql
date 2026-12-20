-- Only the PostgreSQL entrypoint runs as the cluster administrator.
\getenv app_password CINKBOT_DB_PASSWORD
CREATE ROLE cinkbot LOGIN PASSWORD :'app_password';
ALTER DATABASE cinkbot OWNER TO cinkbot;
