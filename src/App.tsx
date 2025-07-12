import VideoPlayer from "./components/VideoPlayer";

export default function App() {
  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-black text-white p-4">
      <h1 className="text-2xl font-bold mb-4">🎥 WebVLC Player</h1>
      <VideoPlayer />
    </div>
  );
}
