import { NextResponse } from "next/server";
export async function GET() {
  return NextResponse.json({
    name: "Эльфа город", short_name: "Эльфа город",
    description: "Семейная игра", start_url: "/", display: "standalone",
    background_color: "#eaf3fc", theme_color: "#17345a",
    icons: []
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
