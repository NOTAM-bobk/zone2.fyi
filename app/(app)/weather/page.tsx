import type { Metadata } from "next";
import { WeatherPlanner } from "@/components/weather/weather-planner";

export const metadata: Metadata = {
  title: "Weather planner",
};

export default function WeatherPage() {
  return <WeatherPlanner />;
}
