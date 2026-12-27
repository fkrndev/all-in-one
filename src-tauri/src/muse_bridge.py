"""The bridge of muse-cli, with files going to Muse as well. Run by `muse_link.rs`.

muse-cli 0.3.39 only sends text. The page of muse.ai writes a file into Muse's workspace in parts and names it in the message, and puts
pictures into the message itself. This does the same. `attach` takes files of this computer and gives what `send` passes on as `items`."""
import base64
import os
import re
import struct
import sys
import uuid

from muse_cli import bridge, gateway

PART = 512 * 1024
MOST = 200 * 1024 * 1024
# A picture up to this size goes into the message, where Muse sees it at once.
INLINE = 5 * 1024 * 1024
# One Noise message holds 65535 bytes, with 16 of its own and the head of the frame.
FRAME = 65000


def send_envelope(self, service_id, frame_bytes):
    whole = gateway.ServiceRequest(service=service_id, payload=frame_bytes).SerializeToString()
    parts = [whole[i:i + FRAME] for i in range(0, len(whole), FRAME)] or [b""]
    chunk_id = struct.unpack("<q", os.urandom(8))[0]
    with self._send_lock:
        for i, part in enumerate(parts):
            frame = gateway.NoiseTransportFrame(chunk_id=chunk_id, chunk_index=i, total_chunks=len(parts), payload=part)
            self.ws.send_bytes(bytes(self.noise.encrypt(frame.SerializeToString())))


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def upload(gw, path, name):
    stem, ext = os.path.splitext(name)
    safe = re.sub(r"[^a-zA-Z0-9._-]", "_", stem)[:80] or "file"
    target = f"workspace/user/files/{safe}_{uuid.uuid4().hex[:8]}{re.sub(r'[^a-zA-Z0-9.]', '_', ext)}"
    with open(path, "rb") as fh:
        first = True
        while True:
            data = fh.read(PART)
            if not data and not first:
                break
            gw.call_json("fs.write", body={"path": target, "data_base64": encoded(data), "overwrite": first, "append": not first, "create_parent": first}, timeout=60)
            first = False
    size = gw.call_json("fs.stat", body={"path": target}).get("size")
    if size != os.path.getsize(path):
        raise bridge.BadRequest(f"{name} did not arrive whole")
    return target


class Backend(bridge.Backend):
    items = None

    def m_attach(self, p):
        out = []
        for file in p.get("files") or []:
            path, name, mime = file["path"], file["name"], file["mime"]
            size = os.path.getsize(path)
            if size > MOST:
                raise bridge.BadRequest(f"{name} is larger than 200 MB")
            if mime.startswith("image/") and size <= INLINE and file.get("look", True):
                out.append({"type": "image", "mime_type": mime, "local": path, "filename": name})
            else:
                out.append({"type": "file_ref", "mime_type": mime, "path": upload(self.gw(), path, name), "filename": name})
        return {"items": out}

    def m_send(self, p):
        items = []
        for item in p.get("items") or []:
            item = dict(item)
            local = item.pop("local", None)
            if local:
                with open(local, "rb") as fh:
                    item["data_base64"] = encoded(fh.read())
            items.append(item)
        gw = self.gw()
        plain = gw._open

        def opened(method, *args, **more):
            if method == "chat.stream":
                more["body"]["items"] = items + more["body"]["items"]
            return plain(method, *args, **more)

        gw._open = opened
        try:
            return super().m_send(p)
        finally:
            del gw._open


gateway.Gateway._send_envelope = send_envelope
bridge.METHODS += ("attach",)
bridge.make_backend = lambda demo, emit: Backend(emit)

if __name__ == "__main__":
    bridge.main(sys.argv[1:])
