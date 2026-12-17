// Camera roles are stable API and database values, including in offline records.
export function roleLabel(value: string) {
  switch (value) {
    case "ورود": return "Entry";
    case "خروج": return "Exit";
    case "حضور": return "Presence";
    default: return value;
  }
}
