import { createRoot } from "react-dom/client";
import { WorkspaceView } from "../src/components/WorkspaceView";
import { DriverView } from "../src/components/DriverView";
createRoot(document.getElementById("root")!).render(window.location.pathname === "/driver"
  ? <DriverView name="Kierowca testowy" driver="rafal" />
  : <WorkspaceView token="synthetic-workspace" initialUserName="Test admin" isAdmin />);
