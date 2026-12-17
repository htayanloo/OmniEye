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

function chooseExample(selector, update) {
  const buttons = document.querySelectorAll(selector);
  function choose(button) {
    buttons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    update(button.dataset);
  }
  buttons.forEach(button => button.addEventListener("click", () => choose(button)));
  choose(Array.from(buttons).find(button => button.getAttribute("aria-pressed") === "true"));
}

const floors = {
  1: "Reception · Alex seen at 09:12",
  2: "Desk 04 occupied · Desk 05 empty",
  3: "Meeting room · Projector moved at 10:26",
};
chooseExample("[data-floor]", ({floor}) => {
  document.querySelector("#floor-info span").textContent = floors[floor];
});

const examples = {
  entrance: ["CAM 01", [1,1,0,0,1,1], "Match enrolled people at the door and record confirmed arrivals."],
  office: ["CAM 02", [0,1,0,1,0,0], "Track occupied seats while keeping names and face images out of the report."],
  stockroom: ["CAM 03", [0,1,1,0,0,0], "Receive alerts for people and lasting changes to the position of objects."],
};
chooseExample("[data-camera]", ({camera}) => {
  const [id, settings, purpose] = examples[camera];
  document.querySelector("#cam-label").textContent = id;
  document.querySelector("#cam-purpose").textContent = purpose;
  document.querySelectorAll(".engine-panel li b").forEach((tag, i) => {
    tag.textContent = settings[i] ? "On" : "Off";
    tag.classList.toggle("on", Boolean(settings[i]));
  });
});
