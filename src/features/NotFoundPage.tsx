import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { EmptyState } from "../components/ui/Display";

export function NotFoundPage({ standalone }: { standalone?: boolean }) {
  const content = (
    <EmptyState
      icon={<Compass className="size-5" />}
      title="Page not found"
      description="The page you're looking for doesn't exist or was moved."
      action={
        <Link to="/app" className="inline-flex h-8 items-center rounded-md bg-accent px-3 text-[13px] font-semibold text-accent-fg">
          Go to dashboard
        </Link>
      }
    />
  );
  return standalone ? <div className="flex min-h-screen items-center justify-center p-6">{content}</div> : <div className="p-6">{content}</div>;
}
