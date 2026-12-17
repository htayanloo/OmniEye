"""Only run on the disposable integration stack."""
import base64
import http.cookiejar
import json
import os
import time
import urllib.error
import urllib.request

import cv2
import numpy as np
import psycopg

from encode import Encoder, process
from rtsp_fixture import cameras
from monitor import identify, record, update_health


def main():
    url = os.environ["DATABASE_URL"]
    if url != "postgres://omnieye:temporary@db/omnieye":
        raise RuntimeError("integration stack required")
    client = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )

    def api(path, method="GET", body=None, status=200):
        req = urllib.request.Request(
            "http://127.0.0.1:8080/api/" + path,
            data=json.dumps(body).encode() if body is not None else None,
            headers={"X-OmniEye": "1", "Content-Type": "application/json"},
            method=method,
        )
        try:
            response = client.open(req, timeout=15)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            assert response.status == status, (path, response.status, status)
            if status == 200:
                if response.headers.get_content_type() == "image/jpeg":
                    return response.read()
                return json.load(response)

    api("session", "POST", "a" * 64, 204)
    assert api("me")["id"] == 0
    personal = api("users", "POST", dict(name="آزمایش", role="viewer"))
    assert len(personal) == 64
    account = api("users")[0]
    uid, _, _, _, revision = account
    assert personal not in str(account)
    admin = client
    visitor = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
    )
    client = visitor
    api("session", "POST", personal, 204)
    assert api("me")["role"] == "viewer"
    api("cameras/summary", status=403)
    api("rtsp/check", "POST", {}, 403)
    api("rtsp/discover", "POST", {"ip":"10.1.1.8"}, 403)
    api("cameras/1/1", status=403)
    api("cameras/1/1", "PATCH", False, 403)
    api("archive", "POST", {}, 403)
    api("archive/1", status=403)
    api("archive/policy", "PUT", 3, 403)
    assert api("alerts")["cameras"] == []
    api("events")
    for path in ["users", "activity", "cameras", "people/1/1", "shifts"]:
        api(path, status=403)
    api("adjustments", "POST", {}, 403)
    client = admin
    assert any(log[2] == uid and log[-1] == 403 for log in api("activity"))
    change = dict(role="attendance", enabled=True, rotate=True)
    replacement = api(f"users/{uid}/{revision}", "PUT", change)
    client = visitor
    api("me", status=401)
    api("session", "POST", personal, 401)
    api("session", "POST", replacement, 204)
    api("shifts")
    api("cameras", status=403)
    client = admin
    api(f"users/{uid}/{revision+1}", "PUT", dict(change, enabled=False, rotate=False))
    client = visitor
    api("me", status=401)
    api("session", "POST", replacement, 401)
    client = admin
    api("rtsp/discover", "POST", {"ip":"10.1.1.1","end":"10.1.2.1"}, 400)
    group = api("groups", "POST", "تست")
    images = []
    for shade in (50, 180, 90, 110, 130, 150, 210):
        ok, data = cv2.imencode(".jpg", np.full((160, 160, 3), shade, np.uint8))
        assert ok
        images.append("data:image/jpeg;base64," + base64.b64encode(data).decode())
    batch = dict(name="six photos", group_id=group, photos=images[:6])
    api("people", "POST", dict(batch, photos=images), 400)
    batch_id = api("people", "POST", batch)
    assert api(f"people/{batch_id}/1") == images[:6]
    api(f"people/{batch_id}/1", "PUT", dict(batch, photos=images[1:]))
    assert api(f"people/{batch_id}/2") == images[1:]
    api(f"people/{batch_id}/1/status",status=409)
    api(f"people/{batch_id}/2", "DELETE", status=204)
    images = images[:2]
    api("webcam/test", "POST", {"image":"invalid"}, 400)
    frame = {"image":images[0]}
    assert api("webcam/test", "POST", frame) == dict(gallery=0,faces=[],truncated=False)
    api("webcam/test", "POST", {"image":"data:image/jpeg;base64,/9j/"}, 400)
    assert api("webcam/test", "POST", frame)["faces"] == []
    person = dict(name="test", group_id=group, photos=images)
    api("people", "POST", dict(person, photos=images * 2), 400)
    pid = api("people", "POST", person)
    assert api(f"people/{pid}/1") == images
    api(f"groups/{group}/1", "DELETE", status=409)
    deadline = time.monotonic() + 60
    while True:
        states = api(f"people/{pid}/1/status")
        if "pending" not in states:
            break
        assert time.monotonic() < deadline, "automatic enrollment timed out"
        time.sleep(.5)
    assert states == ["no_face", "no_face"]
    encoder = Encoder()
    with psycopg.connect(url, autocommit=True) as db:
        assert process(db, encoder, pending_only=True)["rejected"] == 0
        assert process(db, encoder)["rejected"] == 2

        # Exercise the actual recognizer with synthetic landmarks, without a real portrait.
        def synthetic(jpeg):
            image = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
            face = np.array([10, 10, 120, 120, 50, 60, 94, 60, 72, 81,
                             54, 100, 91, 100, 1], np.float32)
            return encoder.feature(image, face)

        assert process(db, synthetic)["stored"] == 2
        assert api(f"people/{pid}/1/status") == ["ready","ready"]
        assert process(db, synthetic)["stored"] == 0
        assert api("webcam/test","POST",frame) == dict(gallery=1,faces=[],truncated=False)
        assert api("events") == []
        def count():
            return db.execute("SELECT count(*) FROM face_embeddings WHERE vector_dims(embedding)=128").fetchone()[0]
        assert count() == 2
        with cameras(base64.b64decode(images[0].split(",")[1])) as rtsp:
            public = dict(name="test", stream=rtsp + "/live", role="ورود", zones=[], image="")
            private = dict(public, name="inventory", stream=rtsp + "/private", image=images[0])
            assert api("rtsp/check", "POST", public).startswith(b"\xff\xd8")
            camera = api("cameras", "POST", public)
            assert camera["enabled"] is True and camera["kind"] == "rtsp"
            api("rtsp/check", "POST", private, 422)
            api("cameras", "POST", private, 422)
            api("rtsp/check", "POST", dict(private, username="viewer", password="wrong"), 422)
            login = dict(private, username="viewer", password="sample-pass")
            assert api("rtsp/check", "POST", login).startswith(b"\xff\xd8")
            extra = api("cameras", "POST", login)
            assert extra["username"] == "viewer" and "password" not in extra
            raw, secret = db.execute("SELECT data,camera_secret FROM cameras WHERE id=%s", (extra["id"],)).fetchone()
            assert "password" not in raw and secret and b"sample-pass" not in secret
            assert "sample-pass" not in str(api("cameras"))
            assert "sample-pass" not in str(api("cameras/summary"))
            assert api("snapshot", "POST", dict(stream=private["stream"])).startswith(b"\xff\xd8")
        extra_path = f"cameras/{extra['id']}"
        assert api("cameras/summary")[-1]["image"] == ""
        assert api(extra_path+"/1")["image"] == images[0]
        assert api(extra_path+"/1","PATCH",False) == 2
        api(extra_path+"/1","PATCH",True,409)
        changed = api(extra_path+"/2")
        assert not changed["enabled"] and changed["image"] == images[0]
        api(extra_path+"/2","DELETE",status=204)
        assert api("archive/policy") == 7
        api("archive/policy", "PUT", 0, 400)
        query = dict(start="2000-01-01", end="2099-12-31", camera="test", person="", status="all")
        face = dict(id=pid, name="test", score=.87, portrait=images[0], x=.1, y=.1, width=.2, height=.2)
        fixture = json.dumps([face, dict(face, id=None, name=None, score=None, x=.6)])
        def capture():
            db.execute("SELECT archive_capture(%s,1,%s,%s::jsonb)",
                       (camera["id"], base64.b64decode(images[0].split(",")[1]), fixture))
        capture()
        capture()
        frames = api("archive", "POST", query)
        assert len(frames) == 1 and len(frames[0][3]) == 2
        fid = frames[0][0]
        assert api(f"archive/{fid}") == images[0]
        assert api("archive", "POST", dict(query, before=fid)) == []
        assert api("archive", "POST", dict(query, camera="missing")) == []
        assert len(api("archive", "POST", dict(query, person="test"))[0][3]) == 1
        assert api("archive", "POST", dict(query, status="unknown"))[0][3][0]["id"] is None
        api(f"archive/{fid}", "DELETE", status=204)
        api(f"archive/{fid}", status=404)
        capture()
        db.execute("UPDATE face_frames SET taken=now()-interval '2 days'")
        api("archive/policy", "PUT", 1, 204)
        assert api("archive", "POST", query) == []
        api("archive/policy", "PUT", 7, 204)
        assert api("alerts")["cameras"][0][-1] is True
        for _ in range(2):
            update_health(db, camera["id"], 1, True)
        assert api("alerts")["cameras"][0][2] is None
        update_health(db, camera["id"], 1, True)
        assert api("alerts")["cameras"][0][2] is not None
        update_health(db, camera["id"], 1, False, True)
        health = api("alerts")["cameras"][0]
        assert health[2] is None and health[3] and not health[4]
        client = visitor
        api("alerts", status=401)
        client = admin
        local = dict(kind="webcam", stream="", name="local", role="حضور", image="", zones=[])
        api("cameras","POST",dict(local,stream=camera["stream"]),400)
        webcams = [api("cameras","POST",dict(local,name=f"local {i}")) for i in range(2)]
        assert all(c["kind"] == "webcam" and c["stream"] == "" for c in webcams)
        wall = api("dashboard")
        assert wall["limit"] == 1
        assert wall["cameras"] == [[camera["id"], 1, "test", "ورود", public["stream"]]]
        api(f"dashboard/{camera['id']}/1/recognize", "POST", status=503)
        api(f"dashboard/{webcams[0]['id']}/1/recognize", "POST", status=404)
        probe = {"stream": camera["stream"]}
        for endpoint in ("snapshot", "preview"):
            api(endpoint, "POST", {"stream": camera["stream"] + "/other"}, 403)
        person_key, score = identify(db, synthetic(base64.b64decode(images[0].split(",")[1])), .55)
        assert person_key == (pid, 1)
        hits = {(*person_key, ""): score}
        for webcam in webcams:
            assert record(db, webcam["id"], 1, hits, hits) == 0
            api(f"cameras/{webcam['id']}/1", "DELETE", status=204)
        assert record(db, camera["id"], 2, hits, hits) == 0
        assert record(db, camera["id"], 1, hits, hits) == 1
        assert record(db, camera["id"], 1, hits, hits) == 0
        events = api("events")
        assert len(events) == 1 and events[0][2:7] == [pid, "test", "test", "ورود", ""]
        path = f"cameras/{camera['id']}"
        disabled = api(path + "/1", "PUT", dict(camera, enabled=False, role="خروج"))
        assert api("dashboard")["cameras"] == []
        assert api("alerts")["cameras"] == []
        api(f"dashboard/{camera['id']}/2/recognize", "POST", status=404)
        assert not disabled["enabled"] and not api("cameras")[0]["enabled"]
        for endpoint in ("snapshot", "preview"):
            api(endpoint, "POST", probe, 403)
        assert record(db, camera["id"], 2, hits, hits) == 0
        active = api(path + "/2", "PUT", dict(disabled, enabled=True))
        assert api("dashboard")["cameras"][0][1] == 3
        api(f"dashboard/{camera['id']}/1/recognize", "POST", status=404)
        assert active["enabled"] and record(db, camera["id"], 3, hits, hits) == 1
        day = db.execute("SELECT to_char(min(observed_at) AT TIME ZONE 'Asia/Tehran', 'YYYY-MM-DD') FROM attendance_events").fetchone()[0]
        filters = dict(start=day, end=day, group=group, person=pid)
        report = api("reports", "POST", filters)
        assert report[0][2:7] == [pid, "test", "تست", "test", "ورود"]
        assert api("reports", "POST", dict(filters, person=-1)) == []
        assert api("reports", "POST", dict(filters, group=-1)) == []
        api("reports","POST",dict(filters,start="2026-02-31",end="2026-03-01"),400)
        api("reports","POST",dict(filters,start="2026-03-02",end="2026-03-01"),400)
        night = dict(name="شب", start="2025-03-21", end="2025-03-22", weekdays=[5,6],
                     start_min=1320, end_min=360, grace=10, members=[pid])
        yesterday = db.execute("SELECT to_char((now() AT TIME ZONE 'Asia/Tehran')::date-1,'YYYY-MM-DD')").fetchone()[0]
        api("shifts", "POST", dict(night, start=yesterday, end=yesterday, weekdays=list(range(7)),
                                   start_min=480, end_min=960), 204)
        temp_plan = api("shifts")[0][0]
        assert api("alerts")["shifts"][0][-1] is None
        entry = dict(start=yesterday, end=yesterday, person=pid, reason="test")
        api("adjustments", "POST", dict(entry, kind="add", seconds=8*3600+1200, role="ورود"), 204)
        assert api("alerts")["shifts"][0][-1] == 600000
        api("adjustments", "POST", dict(entry, kind="leave"), 204)
        assert not api("alerts")["shifts"]
        api(f"shifts/{temp_plan}/1", "DELETE", status=204)
        api("shifts","POST",night,204)
        plan_id = api("shifts")[0][0]
        api("shifts","POST",night,409)
        api("shifts","POST",dict(night,start="2025-03-23",end="2025-03-23",
                                 weekdays=[0],start_min=300,end_min=600),409)
        api("shifts","POST",dict(night,weekdays=[]),400)
        shift_filters = dict(filters,start=night["start"],end=night["end"])
        slots=api("shift-report","POST",shift_filters)
        assert len(slots)==2 and all(r[10] is None for r in slots)
        assert slots[0][6]-slots[0][5]==8*3600000
        for stamp, role in [("2025-03-21 22:20:00+03:30","ورود"),("2025-03-22 06:10:00+03:30","خروج")]:
            db.execute("""
                INSERT INTO attendance_events(observed_at,person_id,camera_id,camera_revision,
                    camera_name,role,zone,similarity,model_version)
                VALUES (%s::timestamptz,%s,1,1,'test',%s,'',0.9,'fixture')
            """,(stamp,pid,role))
        rows=api("shift-report","POST",shift_filters)
        assert [r[11] for r in rows]==["ورود","خروج",None]
        assert rows[0][0]==rows[1][0]=="2025-03-21"
        # Calendar precedence, correction audit, reversible changes and conflict rollback.
        single = dict(start=night["start"], end=night["start"], person=pid)
        change = dict(single, reason="test")
        def adjustments():
            return api("adjustments/history", "POST", single)
        def revoke_last():
            entry = adjustments()["changes"][0]
            api(f"adjustments/{entry[0]}", "DELETE", status=204)
            assert adjustments()["changes"][0][-1] is not None
        api("adjustments","POST",dict(change,kind="holiday",person=None),204)
        assert api("shift-report","POST",shift_filters)[0][12]=="holiday"
        api("adjustments","POST",dict(change,kind="leave"),204)
        api("adjustments","POST",dict(change,kind="mission",end=night["end"]),409)
        calendar=api("shift-report","POST",shift_filters)
        assert calendar[0][12]=="leave" and calendar[-1][12] is None
        revoke_last()
        assert api("shift-report","POST",shift_filters)[0][12]=="holiday"
        holiday=next(c[0] for c in adjustments()["changes"] if c[2]=="holiday")
        api(f"adjustments/{holiday}","DELETE",status=204)
        original = adjustments()["originals"][0]
        fix=dict(change,kind="replace",event=original[0],seconds=22*3600,role="ورود")
        api("adjustments","POST",fix,204)
        api("adjustments","POST",fix,409)
        fixed=api("reports","POST",single)[0]
        assert fixed[1].endswith("22:00:00") and fixed[8] is None
        assert api("shift-report","POST",shift_filters)[0][10]==rows[0][5]
        assert adjustments()["originals"][0][1]=="22:20:00"
        revoke_last()
        api("adjustments","POST",dict(change,kind="exclude",event=original[0]),204)
        assert api("reports","POST",single)==[]
        api("adjustments","POST",dict(change,kind="add",seconds=22*3600,role="ورود"),204)
        assert api("reports","POST",single)[0][5]=="ثبت دستی"
        revoke_last()
        assert api("reports","POST",single)==[]
        excluded=next(c[0] for c in adjustments()["changes"] if c[2]=="exclude")
        api(f"adjustments/{excluded}","DELETE",status=204)
        assert api("reports","POST",single)[0][1].endswith("22:20:00")
        api(f"shifts/{plan_id}/1","PUT",dict(night,grace=15),204)
        api(f"shifts/{plan_id}/1","DELETE",status=409)
        api(f"shifts/{plan_id}/2","DELETE",status=204)
        assert api("shift-report","POST",shift_filters)==[]
        api(path + "/3", "DELETE", status=204)
        api("snapshot", "POST", probe, 403)
        api(f"people/{pid}/1", "PUT", dict(person, photos=images[:1]))
        api(f"people/{pid}/1", "PUT", person, 409)
        assert count() == 1
        api(f"people/{pid}/2", "DELETE", status=204)
        assert count() == 0
        assert db.execute("SELECT count(*) FROM photo_rejections").fetchone()[0] == 0
        assert api("events") == []
    api(f"groups/{group}/1", "DELETE", status=204)
    api("session", "DELETE", status=204)
    print("Directory, CPU inference and pgvector integration OK")


if __name__ == "__main__":
    main()
