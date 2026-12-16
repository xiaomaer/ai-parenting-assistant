#!/usr/bin/env bash
# PostgreSQL 镜像只在初始化空数据卷时运行此脚本。
set -eu

export PARENTING_MIGRATION_PASSWORD="$(cat /run/secrets/db_migration_password)"
export PARENTING_APP_PASSWORD="$(cat /run/secrets/db_app_password)"
test -n "$PARENTING_MIGRATION_PASSWORD"
test -n "$PARENTING_APP_PASSWORD"

psql -X --set=ON_ERROR_STOP=1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" <<'SQL'
\getenv migrator_password PARENTING_MIGRATION_PASSWORD
\getenv app_password PARENTING_APP_PASSWORD
BEGIN;
CREATE EXTENSION vector;
CREATE ROLE parenting_migrator LOGIN PASSWORD :'migrator_password';
CREATE ROLE parenting_app LOGIN PASSWORD :'app_password';
REVOKE CONNECT, TEMPORARY ON DATABASE parenting FROM PUBLIC;
GRANT CONNECT, CREATE ON DATABASE parenting TO parenting_migrator;
GRANT CONNECT ON DATABASE parenting TO parenting_app;
ALTER SCHEMA public OWNER TO parenting_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO parenting_app;
ALTER DEFAULT PRIVILEGES FOR ROLE parenting_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO parenting_app;
ALTER DEFAULT PRIVILEGES FOR ROLE parenting_migrator IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO parenting_app;
COMMIT;
SQL
