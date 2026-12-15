import { createRoot } from "react-dom/client";
import { ProbeMaker } from "./ProbeMaker";
import "./probemaker.css";
import "./site.css";

createRoot(document.getElementById("root")!).render(
  <>
    <header><b>probemaker</b><span className="pm-note">probe geometry for spike sorting: pick, re-lay or draw a probe; save .prb or probeinterface JSON</span></header>
    <ProbeMaker />
  </>,
);
