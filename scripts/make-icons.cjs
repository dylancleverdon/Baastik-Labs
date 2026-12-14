// Renders the app icon (greyscale dawn, black rooftops, a silhouette mid-leap) to PNGs for the
// Mac and Android shells. Dev-only: run once with `node scripts/make-icons.cjs` and commit the PNGs.
const { chromium } = require("playwright");
const fs = require("node:fs");
const html = `<canvas id=c width=1024 height=1024></canvas><script>
const c=document.getElementById('c').getContext('2d');
const r=(x,y,w,h,rad)=>{c.beginPath();c.roundRect(x,y,w,h,rad);};
r(0,0,1024,1024,220);c.clip();
const g=c.createLinearGradient(0,0,0,1024);g.addColorStop(0,'#1f1f1f');g.addColorStop(0.62,'#d9d9d9');g.addColorStop(1,'#9a9a9a');
c.fillStyle=g;c.fillRect(0,0,1024,1024);
c.fillStyle='#ffffff';c.beginPath();c.arc(640,640,170,0,7);c.fill();
c.fillStyle='#bcbcbc';for(let i=0;i<5;i++)c.fillRect(470,660+i*28,340,6+i*3);
c.fillStyle='#8c8c8c';[[60,560,90,500],[170,600,120,460],[310,520,80,540],[820,580,110,480],[900,500,90,560]].forEach(([x,y,w,h])=>c.fillRect(x,y,w,h));
c.fillStyle='#000';c.fillRect(0,820,560,220);c.fillRect(700,760,340,280);
c.fillStyle='#fff';c.fillRect(0,820,560,8);c.fillRect(700,760,340,8);
c.save();c.translate(520,560);c.rotate(-0.15);c.fillStyle='#000';c.strokeStyle='#000';
c.beginPath();c.arc(0,-120,46,0,7);c.fill();
c.beginPath();c.moveTo(-40,-80);c.lineTo(40,-80);c.lineTo(30,10);c.lineTo(-30,10);c.closePath();c.fill();
c.lineWidth=26;c.lineCap='round';
c.beginPath();c.moveTo(0,10);c.lineTo(70,60);c.lineTo(40,120);c.stroke();
c.beginPath();c.moveTo(0,10);c.lineTo(-60,80);c.lineTo(-130,70);c.stroke();
c.beginPath();c.moveTo(-30,-70);c.lineTo(-150,-110);c.stroke();
c.lineWidth=14;c.beginPath();c.moveTo(-50,40);c.lineTo(60,-180);c.stroke();
c.fillStyle='#fff';c.fillRect(8,-130,40,10);c.restore();
</script>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
  await p.setContent(html);
  const full = await p.locator("#c").screenshot({ omitBackground: true });
  fs.mkdirSync("desktop", { recursive: true });
  fs.writeFileSync("desktop/icon.png", full);
  for (const [dir, size] of [["mdpi", 48], ["hdpi", 72], ["xhdpi", 96], ["xxhdpi", 144], ["xxxhdpi", 192]]) {
    await p.setViewportSize({ width: 1024, height: 1024 });
    const data = await p.evaluate((s) => { const o = document.createElement("canvas"); o.width = o.height = s; o.getContext("2d").drawImage(document.getElementById("c"), 0, 0, s, s); return o.toDataURL("image/png").split(",")[1]; }, size);
    const d = `android/app/src/main/res/mipmap-${dir}`;
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(`${d}/ic_launcher.png`, Buffer.from(data, "base64"));
  }
  await b.close();
  console.log("icons written");
})();
