import type { ProcessedFrame } from "./webcam.ts";

export function FaceResult({
  image,
  result,
  time,
  clear,
}: ProcessedFrame & {
  clear?: () => void;
}) {
  return (
    <div className="face-result">
      <div className="row">
        <h3>{time ? "نتیجه فریم · " + time : "نتیجه آزمایش"}</h3>
        {clear && (
          <button className="ghost" onClick={clear}>
            بستن نتیجه
          </button>
        )}
      </div>
      <div className="frame">
        <img src={image} alt="فریم آزمایش وب‌کم" />
        {result.faces.map((face, i) => (
          <div
            key={i}
            className={face.name ? "face-box matched" : "face-box"}
            style={{
              left: face.x * 100 + "%",
              top: face.y * 100 + "%",
              width: face.width * 100 + "%",
              height: face.height * 100 + "%",
            }}
          >
            <bdi>
              {(i + 1).toLocaleString("fa-IR")} ·{" "}
              {face.name ?? (result.gallery ? "ناشناس" : "چهره")}
            </bdi>
          </div>
        ))}
      </div>
      <div role={time ? undefined : "status"}>
        {!result.faces.length && (
          <p>چهره‌ای پیدا نشد. نور و فاصله از دوربین را بررسی کنید.</p>
        )}
        {!result.gallery && (
          <p>
            هیچ فردی برای تطبیق آماده نیست. در بخش افراد، وضعیت پردازش عکس‌ها را
            بررسی کنید.
          </p>
        )}
        {result.truncated && <p>فقط ۱۰ چهره اول بررسی شدند.</p>}
        {result.gallery > 0 && result.faces.length > 0 && (
          <>
            <ol>
              {result.faces.map((face, i) => (
                <li key={i}>
                  {face.score === null ? (
                    "تطبیق معتبر پیدا نشد"
                  ) : (
                    <>
                      {face.name} · شناسه {face.id} · شباهت{" "}
                      <bdi>{face.score.toFixed(3)}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ol>
            <p>
              تطبیق با {result.gallery.toLocaleString("fa-IR")} فرد انجام شد.
              امتیاز شباهت، احتمال درستی نتیجه نیست.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
