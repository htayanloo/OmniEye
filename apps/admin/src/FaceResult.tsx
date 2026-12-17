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
        <h3>{time ? "Frame result · " + time : "Test result"}</h3>
        {clear && (
          <button className="ghost" onClick={clear}>
            Close result
          </button>
        )}
      </div>
      <div className="frame">
        <img src={image} alt="Webcam test frame" />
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
              {(i + 1).toLocaleString("en-US")} ·{" "}
              {face.name ?? (result.gallery ? "Unknown" : "Face")}
            </bdi>
          </div>
        ))}
      </div>
      <div role={time ? undefined : "status"}>
        {!result.faces.length && (
          <p>No face detected. Check lighting and distance from the camera.</p>
        )}
        {!result.gallery && (
          <p>
            No profiles are ready for matching. Check photo processing status in
            People.
          </p>
        )}
        {result.truncated && <p>Only the first 10 faces were checked.</p>}
        {result.gallery > 0 && result.faces.length > 0 && (
          <>
            <ol>
              {result.faces.map((face, i) => (
                <li key={i}>
                  {face.score === null ? (
                    "No valid match found"
                  ) : (
                    <>
                      {face.name} · ID {face.id} · Similarity{" "}
                      <bdi>{face.score.toFixed(3)}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ol>
            <p>
              Compared with {result.gallery.toLocaleString("en-US")} people.
              A similarity score is not a probability of a correct match.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
