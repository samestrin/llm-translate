# Use an official Python runtime as a parent image
FROM python:3.10-slim

# Install FFmpeg for audio processing and curl for healthchecks
RUN apt-get update && apt-get install -y ffmpeg curl && apt-get clean && rm -rf /var/lib/apt/lists/*

# Set the working directory in the container
WORKDIR /app

# uv installs the locked dependencies (pyproject.toml, uv.lock)
COPY --from=ghcr.io/astral-sh/uv:0.13.13 /uv /bin/uv

# The virtualenv lives outside /app, so the dev override's ./backend:/app mount
# (docker-compose.dev.yml) does not hide it. Its bin comes first on PATH, so the
# CMD below runs its uvicorn. Use the image's Python, never download one.
ENV UV_PROJECT_ENVIRONMENT=/opt/venv \
    UV_PYTHON_DOWNLOADS=never \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/opt/venv/bin:$PATH"

# Copy the dependency files to the working directory
COPY pyproject.toml uv.lock ./

# Install the runtime dependencies only, exactly as locked
RUN uv sync --locked --no-dev --no-cache

# Copy the content of the local directory to the working directory
COPY . .

# Make port 8000 available to the world outside this container
EXPOSE 8000

# Run the application when the container launches
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]