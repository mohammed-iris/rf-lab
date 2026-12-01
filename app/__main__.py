"""python -m app            -> serve RF Lab on port 9800 (RF_LAB_PORT to change)
python -m app health     -> exit 0 if the server answers (Docker health check)"""
import os
import sys
import urllib.request


def main():
    port = int(os.environ.get("RF_LAB_PORT", "9800"))
    cmd = sys.argv[1] if len(sys.argv) > 1 else "serve"
    if cmd == "health":
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=4)
        except OSError:
            sys.exit(1)
        return
    if cmd != "serve":
        sys.exit(f"unknown command {cmd!r}: use serve or health")
    import uvicorn
    uvicorn.run("app.main:app", host="0.0.0.0", port=port, log_level="info")


if __name__ == "__main__":
    main()
