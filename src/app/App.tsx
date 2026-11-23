import QuitConfirm from "@/app/QuitConfirm";
import DatasetsScreen from "@/domain/dataset/components/DatasetsScreen";
import SettingsScreen from "@/domain/settings/components/SettingsScreen";
import WorkspaceGate from "@/domain/workspace/components/WorkspaceGate";
import { useWorkspace } from "@/domain/workspace/queries/workspace";

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

// Both windows load this page; the window label picks the screen (labels in tauri.conf.json).
const isSettingsWindow = getCurrentWebviewWindow().label === "settings";

export default function App() {
  if (isSettingsWindow) {
    return <SettingsScreen />;
  }

  return (
    <>
      <WorkspaceGate>
        <MainScreen />
      </WorkspaceGate>
      <QuitConfirm />
    </>
  );
}

function MainScreen() {
  const { workspace } = useWorkspace();

  if (workspace?.kind !== "open") {
    return null;
  }

  // A new session (another workspace opened) starts the screen fresh.
  return (
    <DatasetsScreen
      key={workspace.mediaSession}
      session={workspace.mediaSession}
    />
  );
}
