import { useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { AlertCircle } from "lucide-react";

export default function NotFound() {
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"][data-404]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "robots";
      meta.setAttribute("data-404", "true");
      document.head.appendChild(meta);
    }
    meta.content = "noindex, nofollow";
    return () => {
      meta?.parentNode?.removeChild(meta!);
    };
  }, []);

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-background">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6">
          <div className="flex items-center mb-4 gap-2">
            <AlertCircle className="h-8 w-8 shrink-0 text-red-500" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-card-foreground">404 Page Not Found</h1>
          </div>

          <p className="mt-4 text-sm text-card-foreground">
            The page you are looking for does not exist.
          </p>

          {/* A full page load: custom domains read the address only on load. */}
          <a
            href={import.meta.env.BASE_URL}
            className="mt-4 inline-block py-2 text-sm font-medium text-card-foreground underline underline-offset-4"
            data-testid="link-not-found-home"
          >
            Go to the home page
          </a>
        </CardContent>
      </Card>
    </div>
  );
}
