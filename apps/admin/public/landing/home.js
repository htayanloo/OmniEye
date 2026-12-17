const weeks = [[8, 7, 9, 8, 6], [7, 8, 6, 9, 8], [9, 6, 8, 7, 8]];
const week = document.querySelector(".chart select");
const bars = document.querySelectorAll(".bars span");
function showWeek() {
  bars.forEach((bar, index) => {
    const hours = weeks[week.selectedIndex][index];
    bar.style.setProperty("--hours", hours);
    bar.dataset.hours = hours + "h";
    bar.setAttribute("aria-label", bar.textContent + " " + hours + " hours");
  });
}
showWeek();
week.addEventListener("change", showWeek);

const previews = document.querySelector(".preview").children;
document.querySelectorAll("#workflow details").forEach((step, index) => {
  step.addEventListener("toggle", () => {
    if (!step.open) return;
    Array.from(previews).forEach((preview, i) => preview.hidden = index !== i);
  });
});

const links = Array.from(document.querySelectorAll("nav a"));
const sections = links.map(link => document.querySelector(link.hash));
function updateNav() {
  const atBottom = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  const active = atBottom ? sections.length - 1 :
    sections.findLastIndex(section => section.getBoundingClientRect().top <= innerHeight * .32);
  links.forEach((link, index) => {
    if (index === Math.max(0, active)) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  });
}
updateNav();
window.addEventListener("scroll", updateNav, { passive: true });
window.addEventListener("resize", updateNav);
