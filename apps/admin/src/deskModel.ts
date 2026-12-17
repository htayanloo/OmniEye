import type { Zone } from "./model.ts";

export type Desk = Zone & { id: string };
export type DeskRow = {
  camera: number;
  revision: number;
  name: string;
  desk: Desk;
  status: boolean | null;
  since: number | null;
  seen: number | null;
  occupied: number;
  empty: number;
  elapsed: number;
  enabled?: boolean;
  person?: string | null;
  visits?: Visit[] | null;
  vacancies?: [number, number][] | null;
};

export function createDesk(box: Omit<Zone, "name">, name: string, desks: Desk[]): Desk {
  let index = 1;
  while (desks.some(d => d.name.toLowerCase() === "desk " + index)) index++;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, "0")).join("");
  return { ...box, name: name.trim() || "Desk " + index, id };
}

export function deskStatus(row: DeskRow) {
  if (row.enabled === false) return "Disabled";
  return row.status === null ? "Unknown" : row.status ? "Occupied" : "Empty";
}

export function deskTotals(row: DeskRow) {
  const observed = row.occupied + row.empty;
  return {
    unknown: Math.max(0, row.elapsed - observed),
    percent: observed ? Math.round(row.occupied / observed * 100) : null,
  };
}

type Visit = { id: number; name: string; start: number; end: number };

export function deskPeople(rows: DeskRow[]) {
  return rows.flatMap(row => {
    const groups = new Map<number, Visit[]>();
    for (const visit of row.visits ?? []) {
      const visits = groups.get(visit.id) ?? [];
      visits.push(visit);
      groups.set(visit.id, visits);
    }
    return Array.from(groups, ([id, visits]) => {
      // Only a confirmed vacancy after this person's first sighting counts.
      // Neither missing recognition nor a different occupant proves departure.
      const vacancies = row.vacancies ?? [];
      let cursor = 0;
      const sessions = visits.map((visit, index) => {
        const next = visits[index + 1]?.start ?? Infinity;
        let away = 0;
        const gaps: [number, number][] = [];
        while (cursor < vacancies.length && vacancies[cursor][0] < next) {
          const [a, b] = vacancies[cursor++];
          const start = Math.max(a, visit.end);
          const end = Math.min(b, next);
          if (end > start) {
            gaps.push([start, end]);
            away += end - start;
          }
        }
        return { ...visit, away, gaps };
      });
      return {
        id, name: visits[0].name, row, sessions,
        present: visits.reduce((sum, v) => sum + v.end - v.start, 0),
        away: sessions.reduce((sum, v) => sum + v.away, 0),
      };
    });
  });
}
