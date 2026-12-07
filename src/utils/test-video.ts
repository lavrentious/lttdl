// a tiny clip for tests that need a real video file on disk. each color
// becomes a half second segment, so tests can tell frames apart by brightness
export async function renderTestClip(
  outputPath: string,
  ...colors: string[]
): Promise<void> {
  const inputs = colors.flatMap((color) => [
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=576x1024:r=30:d=0.5`,
  ]);
  const labels = colors.map((_, index) => `[${index}:v]`).join("");
  const process = Bun.spawn({
    cmd: [
      "ffmpeg",
      "-v",
      "error",
      "-y",
      ...inputs,
      "-filter_complex",
      `${labels}concat=n=${colors.length}:v=1:a=0[v]`,
      "-map",
      "[v]",
      "-c:v",
      "mpeg4",
      "-pix_fmt",
      "yuv420p",
      outputPath,
    ],
    stdout: "ignore",
    stderr: "pipe",
  });
  const [exitCode, stderr] = await Promise.all([
    process.exited,
    new Response(process.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(`failed to render the test clip: ${stderr.trim()}`);
  }
}
