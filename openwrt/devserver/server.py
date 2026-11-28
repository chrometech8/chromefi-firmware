#!/usr/bin/env python3
"""Minimal CGI dev server for testing the ChromeFi admin dashboard (or
portal) scripts unmodified, without flashing the EW71. Hand-rolled instead
of http.server.CGIHTTPRequestHandler because that class is deprecated/
removed across recent Python versions - this has no such landmine.

Usage: server.py <www-root-dir> <port>
"""
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler
from socketserver import ThreadingTCPServer
from urllib.parse import urlsplit

CONTENT_TYPES = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".json": "application/json",
}


class Handler(BaseHTTPRequestHandler):
    root = "."

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def _handle(self, method):
        parsed = urlsplit(self.path)
        path = parsed.path
        if path == "/":
            path = "/index.html"
        fs_path = os.path.join(self.root, path.lstrip("/"))

        if "/cgi-bin/" in path:
            self._run_cgi(fs_path, method, parsed.query)
            return

        if method == "GET" and os.path.isfile(fs_path):
            self.send_response(200)
            ext = os.path.splitext(fs_path)[1]
            self.send_header("Content-Type", CONTENT_TYPES.get(ext, "application/octet-stream"))
            self.end_headers()
            with open(fs_path, "rb") as f:
                self.wfile.write(f.read())
        else:
            self.send_response(404)
            self.end_headers()

    def _run_cgi(self, script_path, method, query):
        if not os.path.isfile(script_path):
            self.send_response(404)
            self.end_headers()
            self.wfile.write(f"no such cgi script: {script_path}".encode())
            return

        content_length = self.headers.get("Content-Length", "0")
        env = os.environ.copy()
        env.update({
            "REQUEST_METHOD": method,
            "QUERY_STRING": query,
            "REMOTE_ADDR": self.client_address[0],
            "HTTP_COOKIE": self.headers.get("Cookie", ""),
            "CONTENT_LENGTH": content_length,
            "CONTENT_TYPE": self.headers.get("Content-Type", ""),
        })

        body = b""
        if method == "POST":
            body = self.rfile.read(int(content_length or 0))

        proc = subprocess.run(["/bin/sh", script_path], input=body, capture_output=True, env=env)
        if proc.stderr:
            sys.stderr.write(proc.stderr.decode("utf-8", "replace"))

        output = proc.stdout
        sep = b"\r\n\r\n" if b"\r\n\r\n" in output else b"\n\n"
        if sep in output:
            header_block, _, resp_body = output.partition(sep)
        else:
            header_block, resp_body = b"", output

        self.send_response(200)
        for line in header_block.decode("utf-8", "replace").splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                self.send_header(k.strip(), v.strip())
        self.end_headers()
        self.wfile.write(resp_body)

    def log_message(self, fmt, *args):
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8090
    Handler.root = root
    with ThreadingTCPServer(("127.0.0.1", port), Handler) as httpd:
        print(f"Serving {os.path.abspath(root)} on http://127.0.0.1:{port}/")
        httpd.serve_forever()


if __name__ == "__main__":
    main()
