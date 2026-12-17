"""One bounded ONVIF discovery request from the camera editor."""
import base64
import hashlib
import http.client
import ipaddress
import json
import os
import socket
import sys
import time
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from urllib.parse import urlsplit
from xml.sax.saxutils import escape

SOAP = "http://www.w3.org/2003/05/soap-envelope"
DISCOVERY = "http://schemas.xmlsoap.org/ws/2005/04/discovery"
DEVICE = "http://www.onvif.org/ver10/device/wsdl"
MEDIA = "http://www.onvif.org/ver10/media/wsdl"
WS = "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-"
PRIVATE = tuple(map(ipaddress.ip_network, ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]))


def bounds(first, last):
    a, b = map(ipaddress.IPv4Address, (first, last))
    if not any(a in net and b in net for net in PRIVATE) or not 0 <= int(b)-int(a) < 256:
        raise ValueError("range")
    return int(a), int(b)


def parse(data):
    if len(data) > 524288 or b"<!DOCTYPE" in data or b"\0" in data:
        raise ValueError("xml")
    return ET.fromstring(data)


def probe(message):
    return f"""<s:Envelope xmlns:s="{SOAP}" xmlns:a="http://schemas.xmlsoap.org/ws/2004/08/addressing"
        xmlns:d="{DISCOVERY}" xmlns:n="http://www.onvif.org/ver10/network/wsdl">
        <s:Header><a:MessageID>{message}</a:MessageID>
        <a:To>urn:schemas-xmlsoap-org:ws:2005:04:discovery</a:To>
        <a:Action>{DISCOVERY}/Probe</a:Action></s:Header>
        <s:Body><d:Probe><d:Types>n:NetworkVideoTransmitter</d:Types></d:Probe></s:Body></s:Envelope>""".encode()


def endpoint(uri, ip):
    url = urlsplit(uri)
    if (url.scheme not in ("http", "https") or url.hostname != ip or url.username is not None
            or url.query or url.fragment or not url.path.startswith("/onvif/")):
        raise ValueError("endpoint")
    return url


def match(data, ip, message):
    xml = parse(data)
    if xml.findtext(".//{*}RelatesTo") != message:
        return None
    for node in xml.findall(f".//{{{DISCOVERY}}}ProbeMatch"):
        types = node.findtext("{*}Types") or ""
        scopes = node.findtext("{*}Scopes") or ""
        if "NetworkVideoTransmitter" not in types and "video_encoder" not in scopes:
            continue
        for uri in (node.findtext("{*}XAddrs") or "").split():
            try:
                url = endpoint(uri, ip)
                return {"ip": ip, "port": url.port or (443 if url.scheme == "https" else 80)}
            except ValueError:
                continue
        return {"ip": ip, "port": 80}
    return None


def discover(first, last):
    a, b = bounds(first, last)
    message = "uuid:" + str(uuid.uuid4())
    packet = probe(message)
    found = {}
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 1)
        if a != b:
            try:
                sock.sendto(packet, ("239.255.255.250", 3702))
            except OSError:
                pass
        # Directed WS-Discovery also works across container bridges without multicast forwarding.
        for n in range(a, b + 1):
            try:
                sock.sendto(packet, (str(ipaddress.IPv4Address(n)), 3702))
            except OSError:
                continue
            time.sleep(.005)
        deadline = time.monotonic() + (1.9 if a != b else .7)
        while time.monotonic() < deadline and len(found) < b-a+1:
            sock.settimeout(max(.01, deadline-time.monotonic()))
            try:
                data, (ip, _) = sock.recvfrom(65535)
                if a <= int(ipaddress.IPv4Address(ip)) <= b:
                    item = match(data, ip, message)
                    if item:
                        found[ip] = item
            except socket.timeout:
                break
            except (ValueError, ET.ParseError):
                continue
    return sorted(found.values(), key=lambda row: ipaddress.IPv4Address(row["ip"]))


def security(username, password):
    if not username:
        return ""
    nonce = os.urandom(20)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    digest = hashlib.sha1(nonce + now.encode() + password.encode()).digest()
    return f"""<ws:Security xmlns:ws="{WS}wssecurity-secext-1.0.xsd" xmlns:u="{WS}wssecurity-utility-1.0.xsd">
        <ws:UsernameToken><ws:Username>{escape(username)}</ws:Username>
        <ws:Password Type="{WS}username-token-profile-1.0#PasswordDigest">{base64.b64encode(digest).decode()}</ws:Password>
        <ws:Nonce EncodingType="{WS}soap-message-security-1.0#Base64Binary">{base64.b64encode(nonce).decode()}</ws:Nonce>
        <u:Created>{now}</u:Created></ws:UsernameToken></ws:Security>"""


def call(url, credentials, service, action, content=""):
    body = f"""<s:Envelope xmlns:s="{SOAP}" xmlns:m="{service}" xmlns:t="http://www.onvif.org/ver10/schema">
        <s:Header>{security(*credentials)}</s:Header><s:Body>
        <m:{action}>{content}</m:{action}></s:Body></s:Envelope>""".encode()
    client = http.client.HTTPSConnection if url.scheme == "https" else http.client.HTTPConnection
    conn = client(url.hostname, url.port, timeout=2)
    try:
        conn.request("POST", url.path, body, {"Content-Type": f'application/soap+xml; charset=utf-8; action="{service}/{action}"'})
        response = conn.getresponse()
        data = response.read(524289)
        if response.status in (401, 403) or b"NotAuthorized" in data or b"FailedAuthentication" in data:
            raise PermissionError()
        return parse(data)
    finally:
        conn.close()


def profile_pixels(profile):
    resolution = profile.find("{*}VideoEncoderConfiguration/{*}Resolution")
    if resolution is None:
        return 0
    try:
        return int(resolution.findtext("{*}Width", "0")) * int(resolution.findtext("{*}Height", "0"))
    except ValueError:
        return 0


def streams(ip, device, credentials):
    base = f"{device.scheme}://{device.netloc}/onvif/"
    capabilities = call(device, credentials, DEVICE, "GetCapabilities", "<m:Category>Media</m:Category>")
    media = endpoint(capabilities.findtext(".//{*}Media/{*}XAddr") or base + "media_service", ip)
    profiles = call(media, credentials, MEDIA, "GetProfiles")
    result = []
    ranked = sorted(profiles.findall(".//{*}Profiles"), key=profile_pixels, reverse=True)
    for profile in ranked[:3]:
        token = profile.get("token")
        if not token:
            continue
        setup = ("<m:StreamSetup><t:Stream>RTP-Unicast</t:Stream><t:Transport>"
                 "<t:Protocol>RTSP</t:Protocol></t:Transport></m:StreamSetup>"
                 f"<m:ProfileToken>{escape(token)}</m:ProfileToken>")
        response = call(media, credentials, MEDIA, "GetStreamUri", setup)
        uri = (response.findtext(".//{*}Uri") or "").strip()
        url = urlsplit(uri)
        if (url.scheme in ("rtsp", "rtsps") and url.hostname == ip and url.username is None
                and not url.fragment and len(uri) <= 1024 and uri not in result):
            result.append(uri)
    return result


def run(request):
    ip = request["ip"]
    if request.get("end"):
        return {"devices": discover(ip, request["end"])}
    bounds(ip, ip)
    login = (request.get("username") or "", request.get("password") or "")
    port = request.get("port")
    if not port:
        devices = discover(ip, ip)
        port = devices[0]["port"] if devices else 80
    if not 1 <= port <= 65535:
        raise ValueError("port")
    device = endpoint(f"{'https' if port == 443 else 'http'}://{ip}:{port}/onvif/device_service", ip)
    result = {}
    errors = (OSError, ValueError, ET.ParseError, http.client.HTTPException)
    try:
        paths = streams(ip, device, login)
        result["streams"] = paths
        if paths:
            first = urlsplit(paths[0])
            if first.port:
                result["rtspPort"] = first.port
                return result
    except PermissionError:
        result["auth"] = True
    except errors:
        result["streams"] = []
    # Some devices omit the port or restrict media profiles but expose the
    # configured RTSP listener through the device management service.
    try:
        protocols = call(device, login, DEVICE, "GetNetworkProtocols")
        for item in protocols.findall(".//{*}NetworkProtocols"):
            if ((item.findtext("{*}Name") or "").strip().upper() != "RTSP"
                    or item.findtext("{*}Enabled") not in ("true", "1")):
                continue
            for value in item.findall("{*}Port"):
                number = int(value.text or "0")
                if 1 <= number <= 65535:
                    result["rtspPort"] = number
                    return result
    except PermissionError:
        if not result.get("streams"):
            result["auth"] = True
    except errors:
        pass
    return result


if __name__ == "__main__":
    print(json.dumps(run(json.load(sys.stdin))))
