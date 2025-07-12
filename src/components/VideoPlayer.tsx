import { useRef, useState, useEffect } from "react";

export default function VideoPlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [fileName, setFileName] = useState("");
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const updateTime = () => setCurrentTime(video.currentTime);
    const updateDuration = () => setDuration(video.duration);

    video.addEventListener("timeupdate", updateTime);
    video.addEventListener("loadedmetadata", updateDuration); // ✅ ADD THIS

    return () => {
      video.removeEventListener("timeupdate", updateTime);
      video.removeEventListener("loadedmetadata", updateDuration);
    };
  }, []);

  useEffect(() => {
    const handleKeydown = (e: KeyboardEvent) => {
      const video = videoRef.current;
      if (!video) return;

      switch (e.key) {
        case " ": // space
          e.preventDefault();
          video.paused ? video.play() : video.pause();
          break;
        case "f":
          video.requestFullscreen();
          break;
        case "ArrowLeft":
          video.currentTime -= 5;
          break;
        case "ArrowRight":
          video.currentTime += 5;
          break;
      }
    };

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, []);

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

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (videoRef.current) {
      const value = Number(e.target.value);
      videoRef.current.currentTime = value;
      setCurrentTime(value);
    }
  };

  const handleSpeedChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const speed = Number(e.target.value);
    setPlaybackRate(speed);
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  };

  const handleScreenshot = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL("image/png");

      const link = document.createElement("a");
      link.href = image;
      link.download = "screenshot.png";
      link.click();
    }
  };

  const handlePiP = async () => {
    if (videoRef.current && document.pictureInPictureEnabled) {
      await videoRef.current.requestPictureInPicture();
    }
  };

  return (
    <div className="w-full max-w-3xl">
      <div className="relative aspect-video bg-black border border-gray-600">
        <video ref={videoRef} className="w-full h-full" />
        <canvas ref={canvasRef} className="hidden" />
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <input type="file" accept="video/*" onChange={handleFileChange} />

        <div className="flex flex-col md:flex-row gap-2 md:items-center">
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
          <button
            onClick={handlePiP}
            className="px-4 py-1 bg-purple-600 rounded hover:bg-purple-500"
          >
            Picture-in-Picture
          </button>
          <button
            onClick={handleScreenshot}
            className="px-4 py-1 bg-yellow-500 text-black rounded hover:bg-yellow-400"
          >
            📸 Screenshot
          </button>
        </div>

        <div className="flex flex-col md:flex-row items-center gap-4">
          <label className="text-sm text-gray-300">
            Volume:
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              onChange={handleVolumeChange}
              defaultValue="1"
              className="ml-2"
            />
          </label>

          <label className="text-sm text-gray-300">
            Speed: {playbackRate}x
            <input
              type="range"
              min="0.25"
              max="2"
              step="0.25"
              value={playbackRate}
              onChange={handleSpeedChange}
              className="ml-2"
            />
          </label>
        </div>

        <div className="flex flex-col">
          <input
            type="range"
            min={0}
            max={duration}
            value={currentTime}
            onChange={handleSeek}
            className="w-full"
          />
          <p className="text-sm text-gray-400 text-right">
            {formatTime(currentTime)} / {formatTime(duration)}
          </p>
        </div>

        {fileName && (
          <p className="text-sm text-gray-400">Now Playing: {fileName}</p>
        )}
      </div>
    </div>
  );
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0");
  const s = Math.floor(seconds % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}
