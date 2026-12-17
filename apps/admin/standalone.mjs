import { readFileSync, writeFileSync } from "node:fs";
const html = readFileSync("dist/console.html", "utf8");
const asset = (ext) => {
  const path = html.match(new RegExp("/assets/[\\w-]+\\." + ext))[0];
  return readFileSync("dist" + path, "utf8");
};
const license = readFileSync("public/Vazir-LICENSE.txt", "utf8");
const js = asset("js").replaceAll("</script", "<\\/script");
writeFileSync(
  "dist/OmniEye.html",
  html
    .replace(
      /<script .*?<\/script>/,
      () => '<script type="module">' + js + "</script>",
    )
    .replace(
      /<link rel="stylesheet".*?>/,
      () => "<style>/* " + license + " */" + asset("css") + "</style>",
    ),
);
