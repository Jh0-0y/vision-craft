import Welcome from "@/domain/workspace/components/Welcome";
import { useWorkspace } from "@/domain/workspace/queries/workspace";

/** Shows `children` once a project is open; otherwise Welcome (UI-01), with a banner when the
 * remembered project could not be opened. */
export default function WorkspaceGate({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // queries
  const { workspace, isLoading, retry } = useWorkspace();

  if (isLoading || !workspace) {
    return null;
  }

  if (workspace.kind === "open") {
    return children;
  }

  return (
    <Welcome
      lost={workspace.kind === "unavailable" ? workspace : undefined}
      onRetry={() => void retry()}
    />
  );
}
