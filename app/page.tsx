import { isHiddenApiEnabled } from "@/lib/feature-flags";
import Summarizer from "./summarizer";

// Server wrapper: reads the server-only HIDDEN_API_ENABLED flag and passes it down,
// so the Hidden API toggle is never rendered when the flag is off.
export default function Home() {
  return <Summarizer hiddenApiEnabled={isHiddenApiEnabled()} />;
}
