import license from "@cinkbot/ui/fonts/OFL.txt?raw";

export function GET() {
  return new Response(license);
}
