"""Start the course server on a private ephemeral port for one desktop window."""
import os
from http.server import ThreadingHTTPServer
import app

token = os.environ.pop("OPENAGENT_WINDOW_TOKEN")

class WindowHandler(app.App):
    def send(self, data, mime="application/json", status=200):
        if isinstance(mime, int):
            status, mime = mime, "application/json"
        super().send(data, mime, status)

    def valid(self):
        return super().valid() and self.headers.get("X-OpenAgent-Window") == token

with ThreadingHTTPServer(("127.0.0.1", 0), WindowHandler) as server:
    app.PORT = server.server_port
    print(app.PORT, flush=True)
    server.serve_forever()
