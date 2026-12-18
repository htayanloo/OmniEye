import { useEffect, useState } from "react";
import { request, type FaceTest } from "./api.ts";
import { photoLimit } from "./photos.ts";

type Person = [number, number, string, number | null, number];
type Face = FaceTest["faces"][number] & { suggestion?: number; pose?: string };

// Use the original frame, not the small thumbnail used by the search results.
export async function cropFrame(src: string, face: Pick<Face,"x"|"y"|"width"|"height">) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = img.naturalWidth, h = img.naturalHeight;
  const side = Math.min(w,h,Math.max(face.width*w,face.height*h)*1.5);
  if (side < 64) throw Error("Face too small. Choose a closer view.");
  const x = Math.max(0,Math.min(w-side,(face.x+face.width/2)*w-side/2));
  const y = Math.max(0,Math.min(h-side,(face.y+face.height/2)*h-side/2));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(512,Math.max(160,Math.round(side)));
  canvas.getContext("2d")!.drawImage(img,x,y,side,side,0,0,canvas.width,canvas.height);
  return canvas.toDataURL("image/jpeg",.92);
}

export function ReviewPhoto({src,face}:{src:string;face:Face}) {
  const [people,list] = useState<Person[]>([]);
  const [id,select] = useState(face.id ?? face.suggestion ?? 0);
  const [image,show] = useState("");
  const [message,tell] = useState("");
  const [busy,wait] = useState(false);
  const [saved,done] = useState(false);
  const person = people.find(p=>p[0]===id);
  useEffect(()=>{
    const controller = new AbortController();
    const {signal} = controller;
    void Promise.all([request("directory","GET",undefined,signal).then(r=>r.json()),cropFrame(src,face)])
      .then(([data,url])=>{if(!signal.aborted){list(data.people);show(url);}})
      .catch(e=>{if(!signal.aborted)tell(e.message);});
    return ()=>controller.abort();
  },[src,face]);
  async function approve(p: Person) {
    if(!confirm("Confirm this is "+p[2]+" (#"+p[0]+"). This photo stays in their profile after the archive expires."))return;
    wait(true);
    try {
      const path = "people/"+p[0]+"/"+p[1];
      const photos: string[] = await (await request(path)).json();
      if(photos.includes(image)) throw Error("Already in this profile.");
      if(photos.length>=photoLimit) throw Error("Profile full. Remove a photo in People first.");
      const pose = await (await request("webcam/pose","POST",{image})).json();
      if(!pose.width || ["multiple","none"].includes(pose.direction))
        throw Error("Choose a clear crop containing exactly one face.");
      await request(path,"PUT",{name:p[2],group_id:p[3],photos:[...photos,image]});
      done(true);
      tell("Photo approved. Check processing status in People.");
    } catch(e) {tell(e instanceof Error?e.message:"Could not save photo.");}
    finally {wait(false);}
  }
  return <section>
    <strong>Review enrollment photo</strong>
    {image && !saved && <div className="row">
      <img src={image} alt="Proposed profile crop" style={{width:96,height:96,objectFit:"contain"}}/>
      <label>{face.suggestion && !face.id ? "Unverified track suggestion" : "Verify identity"}
        <select value={id} disabled={busy} onChange={e=>{select(Number(e.target.value));tell("");}}>
          <option value={0}>Select an existing person</option>
          {people.map(p=><option key={p[0]} value={p[0]}>{p[2]} · #{p[0]} ({p[4]}/{photoLimit})</option>)}
        </select>
      </label>
      <button disabled={!person||busy} onClick={()=>person && void approve(person)}>Approve and add</button>
    </div>}
    <small role="status">{message}</small>
  </section>;
}
