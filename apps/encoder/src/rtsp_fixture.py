"""A loopback RTSP/TCP camera for the disposable integration network."""
import base64
import socketserver
import struct
import threading
import time
from contextlib import contextmanager


def packets(jpeg):
    # RFC 2435 type 1, 160 x 160 4:2:0 JPEG with explicit quantization tables.
    tables = b"".join(part[3:67] for part in jpeg.split(b"\xff\xdb")[1:])
    assert len(tables) == 128
    start = jpeg.index(b"\xff\xda") + 2
    scan = jpeg[start + int.from_bytes(jpeg[start:start + 2], "big"):-2]
    for seq in range(120):
        rtp = struct.pack("!BBHII", 0x80, 0x80 | 26, seq, seq * 3600, 42)
        image = struct.pack("!IBBBB", 0, 1, 255, 20, 20)
        payload = rtp + image + struct.pack("!BBH", 0, 0, len(tables)) + tables + scan
        yield struct.pack("!BBH", 36, 0, len(payload)) + payload


class Camera(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(8)
        try:
            while line := self.rfile.readline():
                method, url, _ = line.decode().split()
                headers = {}
                while (line := self.rfile.readline()) not in (b"", b"\r\n"):
                    key, value = line.decode().split(":", 1)
                    headers[key.lower()] = value.strip()
                status = "200 OK"
                fields = ""
                body = ""
                if method == "OPTIONS":
                    fields = "Public: OPTIONS, DESCRIBE, SETUP, PLAY, TEARDOWN\r\n"
                elif method == "DESCRIBE":
                    token = "Basic " + base64.b64encode(b"viewer:sample-pass").decode()
                    if url.endswith("/private") and headers.get("authorization") != token:
                        status = "401 Unauthorized"
                        fields = 'WWW-Authenticate: Basic realm="test"\r\n'
                    else:
                        fields = f"Content-Type: application/sdp\r\nContent-Base: {url}/\r\n"
                        body = ("v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=test\r\nt=0 0\r\n"
                                "m=video 0 RTP/AVP 26\r\na=rtpmap:26 JPEG/90000\r\na=control:track1\r\n")
                elif method == "SETUP":
                    fields = "Session: 42\r\nTransport: RTP/AVP/TCP;unicast;interleaved=0-1\r\n"
                else:
                    fields = "Session: 42\r\n"
                self.wfile.write((f"RTSP/1.0 {status}\r\nCSeq: {headers['cseq']}\r\n"
                                  f"{fields}Content-Length: {len(body)}\r\n\r\n{body}").encode())
                if method == "PLAY":
                    for packet in packets(self.server.jpeg):
                        self.wfile.write(packet)
                        time.sleep(.015)
                    return
        except (ConnectionError, TimeoutError):
            return


@contextmanager
def cameras(jpeg):
    with socketserver.ThreadingTCPServer(("127.0.0.1", 0), Camera) as server:
        server.daemon_threads = True
        server.jpeg = jpeg
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"rtsp://127.0.0.1:{server.server_address[1]}"
        finally:
            server.shutdown()
            thread.join()
