#!/bin/sh
set -eu

load_secret() {
  env_name="$1"
  file_path="$2"
  current_value="$(eval "printf '%s' \"\${$env_name:-}\"")"

  if [ -z "$current_value" ] && [ -r "$file_path" ]; then
    secret_value="$(cat "$file_path")"
    export "$env_name=$secret_value"
  fi
}

load_secret OPENAI_API_KEY /run/secrets/openai_api_key
load_secret LOGIN_PASSWORD /run/secrets/login_password
load_secret DEMO_LOGIN_PASSWORD /run/secrets/demo_login_password

if [ -z "${LOGIN_USERNAME:-}" ] && [ -n "${DEMO_LOGIN_USERNAME:-}" ]; then
  export LOGIN_USERNAME="$DEMO_LOGIN_USERNAME"
fi

if [ -z "${LOGIN_PASSWORD:-}" ] && [ -n "${DEMO_LOGIN_PASSWORD:-}" ]; then
  export LOGIN_PASSWORD="$DEMO_LOGIN_PASSWORD"
fi

if [ -z "${OPENAI_API_KEY:-}" ]; then
  echo "OPENAI_API_KEY is missing. Mount /run/secrets/openai_api_key or set OPENAI_API_KEY." >&2
  exit 1
fi

if [ -z "${LOGIN_USERNAME:-}" ]; then
  echo "LOGIN_USERNAME is missing." >&2
  exit 1
fi

if [ -z "${LOGIN_PASSWORD:-}" ]; then
  echo "LOGIN_PASSWORD is missing. Mount /run/secrets/login_password or set LOGIN_PASSWORD." >&2
  exit 1
fi

exec "$@"
