// Compose the public demo card from the three public posters, without external fonts or network access.
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");
const [demo, output] = process.argv.slice(2);
if (!demo || !output) throw new Error("Usage: node render.cjs DEMO_DIRECTORY OUTPUT.jpg");

function embed(relative, type) {
    return "data:image/" + type + ";base64," + fs.readFileSync(path.join(demo, relative)).toString("base64");
}

const shots = ["alpine", "current", "orbit"].map((clip, i) => {
    const x = 370 + 484 * (i - 1);
    return `<g transform="translate(${x} 123)">
        <image xlink:href="${embed("media/" + clip + "/poster.jpg", "jpeg")}"
          width="460" height="259" clip-path="url(#screen)"/>
        <rect width="460" height="259" rx="16" fill="none" stroke="#cde6ff" stroke-opacity=".23" stroke-width="2"/>
    </g>`;
});
const timeline = Array.from({length: 54}, (_, i) => {
    const x = 60 + i * 20;
    return `<path d="M${x + 8} 540v-${i % 5 ? 8 : 18}" stroke="#78aaba" stroke-width="2"/>
    <rect x="${x}" y="555" width="16" height="12" rx="2" fill="${i === 32 ? "#ffca8c" : i < 32 ? "#8deed4" : "#3a6573"}"/>`;
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="1200" height="630" viewBox="0 0 1200 630">
    <defs>
        <radialGradient id="bg"><stop stop-color="#123a50"/><stop offset="1" stop-color="#06121a"/></radialGradient>
        <clipPath id="screen"><rect width="460" height="259" rx="16"/></clipPath>
    </defs>
    <rect width="1200" height="630" fill="url(#bg)"/>
    <g font-family="Arial, sans-serif" font-weight="bold" fill="#f8faf8">
        <image xlink:href="${embed("assets/mark.svg", "svg+xml")}" x="438" y="38" width="49" height="49"/>
        <text x="502" y="76" font-size="37" letter-spacing="-1.1">Ensomnia <tspan fill="#94e8ce">Labs</tspan></text>
        ${shots.join("")}
        <text x="600" y="459" font-size="71" text-anchor="middle" letter-spacing="-3">Tape<tspan font-family="Georgia, serif" font-style="italic" font-weight="normal" fill="#a4f3df">Deck</tspan></text>
        <text x="600" y="502" font-size="26" text-anchor="middle" fill="#cde6ff">Perception Studio · HLS test tapes for VideoBench</text>
    </g>
    ${timeline.join("")}
    <path d="M700 514h16v12l-8 8-8-8zM708 534v51" fill="#fff" stroke="#fff" stroke-width="3"/>
</svg>`;
sharp(Buffer.from(svg), {density: 144}).resize(1200, 630).jpeg({quality: 94, chromaSubsampling: "4:4:4"}).toFile(output)
    .catch(error => { console.error(error); process.exitCode = 1; });
