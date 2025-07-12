import { useRef, useState } from "react";

export default function VideoPlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [fileName, setFileName] = useState("");

  const handlePlayPause = () => {
    const video = videoRef.current;
    if (!video) return;
    video.paused ? video.play() : video.pause();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFileName(file.name);
      const url = URL.createObjectURL(file);
      if (videoRef.current) {
        videoRef.current.src = url;
        videoRef.current.load();
        videoRef.current.play();
      }
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (videoRef.current) {
      videoRef.current.volume = Number(e.target.value);
    }
  };

  const handleFullscreen = () => {
    if (videoRef.current?.requestFullscreen) {
      videoRef.current.requestFullscreen();
    }
  };

  return (
    <div className="w-full max-w-3xl bg-red-500">
      <div className="relative aspect-video bg-black border border-gray-600">
        <video ref={videoRef} loop controls={false} className="w-full h-full" />
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <input type="file" accept="video/*" onChange={handleFileChange} />
        <div className="flex gap-2">
          <button
            onClick={handlePlayPause}
            className="px-4 py-1 bg-blue-600 rounded hover:bg-blue-500"
          >
            Play/Pause
          </button>
          <button
            onClick={handleFullscreen}
            className="px-4 py-1 bg-green-600 rounded hover:bg-green-500"
          >
            Fullscreen
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            onChange={handleVolumeChange}
            defaultValue="1"
            className="w-40"
          />
        </div>
        {fileName && (
          <p className="text-sm text-gray-400">Now Playing: {fileName}</p>
        )}
      </div>
    </div>
  );
}
