import {
  countCommunityPlanSessions,
  type CommunityPlanDetail,
  type CommunityPlanSession,
  type CommunityPlanWeek,
  type CommunitySessionType,
} from "@/lib/community-plans";

/**
 * Deterministic sample community plans for demo mode and deployments
 * without shared storage. The sessions are realistic enough for the library
 * to look lived-in without signing in. Read-only: never written back.
 */

type SessionSeed = [
  day: number,
  type: CommunitySessionType,
  name: string,
  description: string,
  durationMinutes: number | null,
];

function week(
  weekNumber: number,
  focus: string,
  seeds: readonly SessionSeed[],
): CommunityPlanWeek {
  const sessions: CommunityPlanSession[] = seeds.map(
    ([day, type, name, description, durationMinutes]) => ({
      day,
      type,
      name,
      description,
      durationMinutes,
    }),
  );
  return { weekNumber, focus, sessions };
}

const TEN_K_WEEKS: readonly CommunityPlanWeek[] = [
  week(1, "Settle into a rhythm: two easy days, short intervals, and a relaxed long run.", [
    [2, "intervals", "Intervals · 6 × 400 m", "Warm up 12 min easy with 4 × 20 s strides. Run 6 × 400 m at a controlled hard effort (RPE 8/10) with 90 s easy jog. Cool down 10 min easy.", 45],
    [3, "easy", "Easy run · 5 km", "Relaxed run at conversational pace (RPE 4/10). Finish with 4 × 20 s strides.", 35],
    [5, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, hold 20 min at a comfortably hard tempo effort (RPE 7/10), then cool down 10 min easy.", 45],
    [6, "easy", "Easy run · 5 km", "Keep it light and easy. Spend the last 10 min focusing on cadence.", 35],
    [0, "long", "Long run · 8 km", "Easy long run at conversational effort. Practice drinking a little every 20 min.", 50],
  ]),
  week(2, "Add a little volume while the intervals get longer.", [
    [2, "intervals", "Intervals · 5 × 600 m", "Warm up 12 min easy. Run 5 × 600 m at RPE 8/10 with 2 min easy jog between reps. Cool down 10 min easy.", 50],
    [3, "easy", "Easy run · 6 km", "Easy aerobic run at conversational pace. Keep it flat if your legs feel heavy.", 40],
    [5, "tempo", "Tempo run · 25 min", "Warm up 10 min easy, run 25 min at tempo effort (RPE 7/10), cool down 10 min easy.", 50],
    [6, "easy", "Easy run · 5 km", "Short easy run with 4 × 20 s smooth strides at the end.", 35],
    [0, "long", "Long run · 10 km", "Steady long run at easy effort. Practice fueling with a gel or chews at 40 min.", 60],
  ]),
  week(3, "Peak build week for this block: one longer interval set and a 12 km long run.", [
    [2, "intervals", "Intervals · 4 × 1 km", "Warm up 12 min easy. Run 4 × 1 km at 10K effort (RPE 8/10) with 2–3 min easy jog. Cool down 10 min easy.", 55],
    [3, "cross", "Cross training · 30 min", "Low-impact aerobic cross training: bike, row, or swim easy for 30 min.", 30],
    [4, "easy", "Easy run · 6 km", "Relaxed easy run. Keep your heart rate low and your stride light.", 40],
    [6, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at tempo effort, cool down 10 min easy.", 45],
    [0, "long", "Long run · 12 km", "Easy long run. Hold back early and finish the last 2 km at a steady effort if you feel good.", 70],
  ]),
  week(4, "Cutback week: shorter sessions so the body absorbs the last three weeks.", [
    [2, "intervals", "Intervals · 5 × 400 m", "Warm up 10 min easy. Run 5 × 400 m at RPE 7/10 with 90 s easy jog. Cool down 10 min easy.", 40],
    [3, "easy", "Easy run · 5 km", "Easy run, conversational pace. No strides today.", 35],
    [5, "easy", "Easy run · 4 km", "Short and relaxed. Keep the effort very easy.", 28],
    [0, "long", "Long run · 9 km", "Cutback long run. Keep the effort easy and relaxed the whole way.", 55],
  ]),
  week(5, "Back to building: 6 × 800 m on the track and a 13 km long run.", [
    [2, "intervals", "Intervals · 6 × 800 m", "Warm up 12 min easy with strides. Run 6 × 800 m at 10K effort (RPE 8/10) with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 6 km", "Relaxed easy run to recover from the intervals.", 40],
    [5, "tempo", "Tempo run · 30 min", "Warm up 10 min easy, run 30 min at comfortably hard tempo effort, cool down 10 min easy.", 55],
    [6, "easy", "Easy run · 5 km", "Easy run with 4 × 20 s strides to stay sharp.", 35],
    [0, "long", "Long run · 13 km", "Long run at easy effort. Keep the last 10 min steady but controlled.", 75],
  ]),
  week(6, "Biggest week: race-pace intervals and a 14 km long run.", [
    [2, "intervals", "Intervals · 5 × 1 km", "Warm up 12 min easy. Run 5 × 1 km at goal 10K pace (RPE 8–9/10) with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 6 km", "Easy recovery run. Keep it slow and relaxed.", 40],
    [4, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at tempo effort, cool down 10 min easy.", 45],
    [6, "cross", "Cross training · 30 min", "Easy spin or swim for 30 min to add blood flow without impact.", 30],
    [0, "long", "Long run · 14 km", "Longest run of the plan. Practice race-day breakfast, shoes, and fueling.", 80],
  ]),
  week(7, "Taper week: less volume, a few short sharp touches.", [
    [2, "intervals", "Intervals · 4 × 400 m", "Warm up 10 min easy. Run 4 × 400 m at 10K effort with 2 min easy jog. Cool down 10 min easy.", 35],
    [3, "easy", "Easy run · 5 km", "Easy run with 4 × 20 s relaxed strides.", 35],
    [5, "tempo", "Tempo run · 15 min", "Warm up 10 min easy, run 15 min at tempo effort, cool down 10 min easy.", 38],
    [0, "long", "Long run · 10 km", "Relaxed long run. Keep the effort light and finish feeling fresh.", 60],
  ]),
  week(8, "Race week: short shakeouts, then 10K race day.", [
    [2, "easy", "Easy run · 4 km", "Very easy shakeout with 4 × 20 s strides. Keep it short and relaxed.", 28],
    [4, "intervals", "Race-pace touch · 4 × 200 m", "Warm up 10 min easy, run 4 × 200 m at goal 10K pace with full recovery, cool down 10 min easy.", 30],
    [6, "rest", "Rest day", "Full rest. Walk a little, hydrate, and get an early night.", null],
    [0, "race", "10K race day", "Race day. Warm up 15 min easy with a few strides, settle in early, and build the last 2 km.", 60],
  ]),
];

const HALF_WEEKS: readonly CommunityPlanWeek[] = [
  week(1, "Base week: build easy volume and get used to running five days a week.", [
    [2, "intervals", "Intervals · 5 × 800 m", "Warm up 12 min easy with strides. Run 5 × 800 m at 10K effort with 2 min easy jog. Cool down 10 min easy.", 55],
    [3, "easy", "Easy run · 6 km", "Conversational pace. Keep the effort relaxed.", 40],
    [4, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at comfortably hard tempo effort, cool down 10 min easy.", 45],
    [6, "easy", "Easy run · 5 km", "Short easy run with 4 × 20 s strides at the end.", 35],
    [0, "long", "Long run · 12 km", "Easy long run at conversational effort. Practice fueling early.", 70],
  ]),
  week(2, "Add a little time on the long run and a steady tempo.", [
    [2, "intervals", "Intervals · 4 × 1 km", "Warm up 12 min easy. Run 4 × 1 km at RPE 8/10 with 2–3 min easy jog. Cool down 10 min easy.", 55],
    [3, "easy", "Easy run · 6 km", "Relaxed easy run. Keep it flat and smooth.", 40],
    [4, "tempo", "Tempo run · 25 min", "Warm up 10 min easy, run 25 min at tempo effort, cool down 10 min easy.", 50],
    [6, "easy", "Easy run · 6 km", "Easy run with 6 × 20 s strides.", 40],
    [0, "long", "Long run · 14 km", "Easy long run. Take a gel or chews around 45 min.", 80],
  ]),
  week(3, "Build week: 16 km long run and strength for runners.", [
    [2, "intervals", "Intervals · 6 × 800 m", "Warm up 12 min easy. Run 6 × 800 m at 10K effort with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 7 km", "Easy aerobic run at conversational pace.", 45],
    [4, "strength", "Strength & mobility · 30 min", "Squats, hip hinges, single-leg work, calf raises, and core. Stop 2–3 reps before failure.", 30],
    [6, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at tempo effort, cool down 10 min easy.", 45],
    [0, "long", "Long run · 16 km", "Steady long run at easy effort. Keep the last 15 min controlled.", 90],
  ]),
  week(4, "Cutback week: shorter long run and easier quality work.", [
    [2, "easy", "Easy run · 6 km", "Easy run with 4 × 20 s strides. No hard intervals this week.", 40],
    [3, "cross", "Cross training · 35 min", "Easy cross training: bike, swim, or elliptical for 35 min.", 35],
    [4, "tempo", "Tempo run · 15 min", "Warm up 10 min easy, run 15 min at tempo effort, cool down 10 min easy.", 38],
    [6, "easy", "Easy run · 5 km", "Short easy run. Keep the effort light.", 35],
    [0, "long", "Long run · 12 km", "Cutback long run. Enjoy it and keep the effort easy.", 70],
  ]),
  week(5, "Halfway through the build: 18 km long run and a longer tempo.", [
    [2, "intervals", "Intervals · 5 × 1 km", "Warm up 12 min easy. Run 5 × 1 km at RPE 8/10 with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 7 km", "Relaxed easy run. Focus on cadence and quick feet.", 45],
    [4, "tempo", "Tempo run · 30 min", "Warm up 10 min easy, run 30 min at comfortably hard tempo effort, cool down 10 min easy.", 55],
    [6, "easy", "Easy run · 6 km", "Easy run with 4 × 20 s strides.", 40],
    [0, "long", "Long run · 18 km", "Easy long run. Practice race-day fuel and fluids.", 100],
  ]),
  week(6, "Peak build block: long tempo and a 16 km long run with a steady finish.", [
    [2, "intervals", "Intervals · 6 × 1 km", "Warm up 12 min easy. Run 6 × 1 km at RPE 8/10 with 2 min easy jog. Cool down 10 min easy.", 65],
    [3, "easy", "Easy run · 7 km", "Easy recovery run, conversational pace.", 45],
    [4, "tempo", "Tempo run · 35 min", "Warm up 10 min easy, run 35 min at tempo effort, cool down 10 min easy.", 60],
    [6, "easy", "Easy run · 6 km", "Easy run with 6 × 20 s strides.", 40],
    [0, "long", "Long run · 16 km", "Long run with the last 4 km at a steady effort. Stay controlled.", 90],
  ]),
  week(7, "Longest week: 19 km easy long run and a 30 min tempo.", [
    [2, "intervals", "Intervals · 5 × 1 km", "Warm up 12 min easy. Run 5 × 1 km at goal half-marathon effort (RPE 8/10) with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 7 km", "Easy run, keep it smooth and relaxed.", 45],
    [4, "strength", "Strength & mobility · 30 min", "General strength and mobility. Focus on hips and calves.", 30],
    [6, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at tempo effort, cool down 10 min easy.", 45],
    [0, "long", "Long run · 19 km", "Long run at easy effort. Refill fluids and practice your race breakfast.", 105],
  ]),
  week(8, "Peak week: 21 km long run, the dress rehearsal before the taper.", [
    [2, "intervals", "Intervals · 6 × 800 m", "Warm up 12 min easy. Run 6 × 800 m at goal half-marathon effort with 2 min easy jog. Cool down 10 min easy.", 60],
    [3, "easy", "Easy run · 6 km", "Easy run to recover. Keep the pace very relaxed.", 40],
    [4, "tempo", "Tempo run · 25 min", "Warm up 10 min easy, run 25 min at tempo effort, cool down 10 min easy.", 50],
    [6, "easy", "Easy run · 5 km", "Short easy run with 4 × 20 s strides.", 35],
    [0, "long", "Long run · 21 km", "Longest run of the plan. Practice race shoes, fuel, and pacing for the first 10 km.", 120],
  ]),
  week(9, "Taper starts: 14 km long run and shorter quality sessions.", [
    [2, "intervals", "Intervals · 4 × 1 km", "Warm up 12 min easy. Run 4 × 1 km at goal half-marathon effort with 2 min easy jog. Cool down 10 min easy.", 50],
    [3, "easy", "Easy run · 6 km", "Easy run at conversational pace.", 40],
    [4, "tempo", "Tempo run · 20 min", "Warm up 10 min easy, run 20 min at tempo effort, cool down 10 min easy.", 45],
    [6, "easy", "Easy run · 5 km", "Easy run with 4 × 20 s strides.", 35],
    [0, "long", "Long run · 14 km", "Easy long run. Stay relaxed and finish feeling strong.", 80],
  ]),
  week(10, "Taper week: 10 km long run and a short race-pace block.", [
    [2, "intervals", "Intervals · 4 × 800 m", "Warm up 10 min easy. Run 4 × 800 m at goal half-marathon effort with 2 min easy jog. Cool down 10 min easy.", 45],
    [3, "easy", "Easy run · 5 km", "Easy run with 4 × 20 s strides.", 35],
    [4, "tempo", "Tempo run · 15 min", "Warm up 10 min easy, run 15 min at tempo effort, cool down 10 min easy.", 38],
    [6, "easy", "Easy run · 4 km", "Very easy shakeout run.", 28],
    [0, "long", "Long run · 10 km", "Relaxed long run. Keep the effort easy the whole way.", 60],
  ]),
  week(11, "Race week build-up: short, sharp, and plenty of rest.", [
    [1, "easy", "Easy run · 5 km", "Easy run with 4 × 20 s relaxed strides.", 35],
    [3, "intervals", "Race-pace touch · 3 × 1 km", "Warm up 10 min easy. Run 3 × 1 km at goal half-marathon pace with 2 min easy jog. Cool down 10 min easy.", 40],
    [5, "rest", "Rest day", "Full rest. Hydrate, eat well, and check your race kit.", null],
    [6, "rest", "Rest day", "Full rest. Walk a little and get an early night.", null],
    [0, "rest", "Rest day", "Full rest before race week. Keep moving gently and stay off your feet.", null],
  ]),
  week(12, "Race week: two easy shakeouts, then the half marathon.", [
    [2, "easy", "Easy run · 4 km", "Short easy shakeout with 4 × 20 s strides.", 28],
    [4, "intervals", "Race-pace touch · 2 × 800 m", "Warm up 10 min easy. Run 2 × 800 m at goal half-marathon pace with full recovery. Cool down 10 min easy.", 32],
    [6, "rest", "Rest day", "Rest and prepare race kit and breakfast.", null],
    [0, "race", "Half marathon race day", "Race day. Start a little slower than goal pace, settle in by 5 km, and stay on top of fluids and fuel.", 105],
  ]),
];

const FIVE_K_WEEKS: readonly CommunityPlanWeek[] = [
  week(1, "Start easy: run and walk in short blocks with two rest days between.", [
    [2, "easy", "Easy run · 3 km", "Run 5 min, walk 1 min, repeated until you reach 3 km. Keep the effort easy enough to chat.", 25],
    [4, "easy", "Easy run · 3 km", "Relaxed run at conversational pace. Finish with 4 × 20 s light strides.", 25],
    [0, "long", "Easy run · 4 km", "Longest run of the week at a very easy pace. Walk if you need to.", 32],
  ]),
  week(2, "Build a little time on your feet and add short pickups.", [
    [2, "easy", "Easy run · 3.5 km", "Easy run at conversational pace. Keep your shoulders relaxed.", 28],
    [4, "intervals", "Short intervals · 6 × 1 min", "Warm up 10 min easy. Run 6 × 1 min at a steady quick effort with 90 s walk between. Cool down 5 min easy.", 30],
    [0, "long", "Easy run · 5 km", "Easy long run. Take short walk breaks if you need them.", 38],
  ]),
  week(3, "First 5 km run and a few gentle pickups.", [
    [2, "easy", "Easy run · 4 km", "Easy run with 4 × 20 s relaxed strides.", 32],
    [4, "tempo", "Steady run · 15 min", "Warm up 10 min easy, run 15 min at a steady effort you can hold, cool down 5 min easy.", 30],
    [0, "long", "Easy run · 5.5 km", "Easy long run at conversational effort. Practice drinking water afterward.", 42],
  ]),
  week(4, "Keep building with one slightly longer run.", [
    [2, "easy", "Easy run · 4 km", "Relaxed easy run. Keep the effort light.", 32],
    [4, "intervals", "Intervals · 5 × 400 m", "Warm up 10 min easy. Run 5 × 400 m at a controlled quick effort with 2 min walk or easy jog. Cool down 5 min easy.", 35],
    [0, "long", "Easy run · 6 km", "Easy long run with a few walk breaks if needed.", 45],
  ]),
  week(5, "Taper week: shorter runs with a race-pace touch.", [
    [2, "easy", "Easy run · 3.5 km", "Easy run with 4 × 20 s strides.", 28],
    [4, "tempo", "Steady run · 10 min", "Warm up 10 min easy, run 10 min at a steady effort, cool down 5 min easy.", 25],
    [0, "long", "Easy run · 4.5 km", "Relaxed long run. Keep it short and easy before race week.", 35],
  ]),
  week(6, "Race week: one easy shakeout, then your 5K.", [
    [2, "easy", "Easy run · 3 km", "Short easy shakeout with 4 × 20 s light strides.", 22],
    [4, "rest", "Rest day", "Rest and prepare your kit. Get an early night.", null],
    [0, "race", "5K race day", "Race day. Start controlled, settle into a steady rhythm, and push the last kilometre.", 35],
  ]),
];

const CYCLING_WEEKS: readonly CommunityPlanWeek[] = [
  week(1, "Aerobic base: steady endurance rides and an easy recovery spin.", [
    [2, "easy", "Endurance ride · 60 min", "Steady aerobic ride in zone 2 (RPE 4/10). Spin comfortably and keep the cadence around 85–95 rpm.", 60],
    [4, "tempo", "Tempo ride · 40 min", "Warm up 10 min easy, ride 20 min at a steady tempo effort (RPE 6–7/10), cool down 10 min easy.", 40],
    [6, "long", "Long ride · 2 h", "Easy endurance ride at conversational effort. Eat and drink every 30 min.", 120],
    [0, "easy", "Recovery spin · 30 min", "Very easy spin in zone 1 to flush the legs. No hard efforts.", 30],
  ]),
  week(2, "Build endurance with a 2.5 h long ride and short tempo blocks.", [
    [2, "easy", "Endurance ride · 75 min", "Steady zone 2 ride at RPE 4/10. Keep the effort even on the hills.", 75],
    [4, "tempo", "Tempo ride · 45 min", "Warm up 10 min easy, ride 3 × 8 min at tempo effort with 3 min easy between, cool down 8 min easy.", 45],
    [6, "long", "Long ride · 2 h 30 min", "Long endurance ride. Practice race fuel and fluids every 30–40 min.", 150],
    [0, "easy", "Recovery spin · 30 min", "Easy recovery spin in zone 1. Keep it light.", 30],
  ]),
  week(3, "Peak week of the first block: sweet-spot intervals and a 3 h ride.", [
    [2, "intervals", "Sweet-spot ride · 60 min", "Warm up 10 min easy, ride 3 × 12 min at 88–92% FTP with 4 min easy spin between, cool down 10 min easy.", 60],
    [4, "easy", "Endurance ride · 60 min", "Easy zone 2 ride at RPE 4/10. Keep it relaxed.", 60],
    [6, "long", "Long ride · 3 h", "Long endurance ride with 2 × 15 min steady efforts in the second half if you feel good.", 180],
    [0, "easy", "Recovery spin · 35 min", "Very easy spin, high cadence, low effort.", 35],
  ]),
  week(4, "Recovery week: half the volume and plenty of easy spinning.", [
    [2, "easy", "Endurance ride · 45 min", "Easy zone 2 ride. Keep the effort light.", 45],
    [4, "tempo", "Tempo ride · 40 min", "Warm up 10 min easy, ride 2 × 8 min at tempo effort with 4 min easy between, cool down 10 min easy.", 40],
    [6, "long", "Long ride · 1 h 45 min", "Relaxed endurance ride. Cutback week, so keep it easy the whole way.", 105],
    [0, "easy", "Recovery spin · 30 min", "Easy spin in zone 1.", 30],
  ]),
  week(5, "Back to building: longer sweet-spot blocks and a 3 h long ride.", [
    [2, "intervals", "Sweet-spot ride · 70 min", "Warm up 10 min easy, ride 3 × 15 min at 88–92% FTP with 4 min easy spin between, cool down 10 min easy.", 70],
    [4, "easy", "Endurance ride · 70 min", "Steady zone 2 ride at RPE 4/10.", 70],
    [6, "long", "Long ride · 3 h", "Long endurance ride. Stay on top of fueling and keep the effort steady.", 180],
    [0, "easy", "Recovery spin · 30 min", "Very easy spin to start the week fresh.", 30],
  ]),
  week(6, "Peak endurance week: 2 × 20 min threshold efforts and a 3.5 h ride.", [
    [2, "intervals", "Threshold ride · 70 min", "Warm up 12 min easy. Ride 2 × 20 min at threshold effort (RPE 8/10) with 5 min easy spin between. Cool down 10 min easy.", 70],
    [4, "easy", "Endurance ride · 60 min", "Easy zone 2 ride. Keep the legs turning.", 60],
    [6, "long", "Long ride · 3 h 30 min", "Longest ride of the plan. Practice race-day nutrition and pacing.", 210],
    [0, "easy", "Recovery spin · 30 min", "Very easy spin in zone 1.", 30],
  ]),
  week(7, "Taper: shorter rides and a couple of short efforts to stay sharp.", [
    [2, "tempo", "Tempo ride · 50 min", "Warm up 10 min easy, ride 2 × 10 min at tempo effort with 4 min easy spin between, cool down 10 min easy.", 50],
    [4, "easy", "Endurance ride · 45 min", "Easy zone 2 ride with 3 × 30 s fast pedals.", 45],
    [6, "long", "Long ride · 2 h", "Steady endurance ride. Keep it relaxed and finish fresh.", 120],
    [0, "easy", "Recovery spin · 30 min", "Very easy spin.", 30],
  ]),
  week(8, "Final week: easy spins and a strong 100 km goal ride.", [
    [2, "easy", "Endurance ride · 40 min", "Easy spin with 3 × 1 min tempo efforts to keep the legs sharp.", 40],
    [4, "rest", "Rest day", "Rest and prepare your bike, kit, and fuel.", null],
    [6, "long", "Goal ride · 100 km", "Your 100 km ride. Start steady, hold zone 2, and eat and drink on a schedule from the first hour.", 240],
    [0, "easy", "Recovery spin · 30 min", "Very easy spin to finish the block.", 30],
  ]),
];

const JOSH_KERR_WEEKS: readonly CommunityPlanWeek[] = [
  week(1, "Build a calm rhythm: two quality days, easy running between them, and a long run with short strides.", [
    [1, "easy", "Easy run + strides · 40 min", "Relaxed run at conversational effort (RPE 3–4/10). Finish with 4 × 20 s smooth strides on a flat path.", 40],
    [2, "tempo", "Tempo · 3 × 6 min", "Warm up 15 min easy. Run 3 × 6 min at a controlled threshold effort (RPE 6–7/10) with 2 min easy jog between. Cool down 10 min easy. Add a short strength session after the run if you lift.", 55],
    [3, "easy", "Easy run · 35 min", "Keep it easy and relaxed (RPE 3–4/10). No hard efforts today.", 35],
    [5, "intervals", "Track session · 8 × 200 m", "Warm up 15 min easy with drills and 4 strides. Run 8 × 200 m at a controlled fast effort (RPE 7–8/10) with 200 m slow jog recovery. Cool down 10 min easy. Strength after the run if you lift.", 45],
    [6, "rest", "Rest day", "Full rest from running. Walk, stretch, and get an early night.", null],
    [0, "long", "Long run · 65 min", "Easy long run (RPE 4/10). Finish with 4 × 20 s relaxed strides in the last 20 min.", 65],
  ]),
  week(2, "Add a little volume: longer tempo blocks, 400 m repeats, and a 75 min long run.", [
    [1, "easy", "Easy run + strides · 45 min", "Relaxed aerobic run at conversational pace. Finish with 4 × 20 s smooth strides.", 45],
    [2, "tempo", "Tempo · 2 × 10 min", "Warm up 15 min easy. Run 2 × 10 min at a controlled threshold effort (RPE 6–7/10) with 3 min easy jog between. Cool down 10 min easy. Strength after the run if you lift.", 55],
    [3, "easy", "Easy run · 40 min", "Keep the effort easy enough to chat (RPE 3–4/10). Stay relaxed on any hills.", 40],
    [5, "intervals", "Track session · 6 × 400 m", "Warm up 15 min easy with drills and strides. Run 6 × 400 m at controlled 5K effort (RPE 7–8/10) with 90 s easy jog between. Cool down 10 min easy.", 45],
    [6, "rest", "Rest day", "Full rest from running. Mobility and an early night help the next block.", null],
    [0, "long", "Long run · 75 min", "Easy long run at RPE 4/10. Keep it relaxed and finish with 4 × 20 s strides.", 75],
  ]),
  week(3, "A steady build week: continuous tempo, 600 m repeats, and a long run with a controlled finish.", [
    [1, "easy", "Easy run + strides · 45 min", "Easy conversational run, then 4 × 20 s strides. Keep the strides quick but relaxed.", 45],
    [2, "tempo", "Tempo · 20 min", "Warm up 15 min easy. Hold 20 min at a controlled threshold effort (RPE 6–7/10). Cool down 10 min easy. Strength after the run if you lift.", 50],
    [3, "easy", "Easy run · 40 min", "Relaxed easy run (RPE 3–4/10). No strides or hard efforts today.", 40],
    [5, "intervals", "Track session · 5 × 600 m", "Warm up 15 min easy with drills and strides. Run 5 × 600 m at goal 5K effort (RPE 7–8/10), keeping the last 200 m smooth and quicker. 2 min slow jog between reps. Cool down 10 min easy.", 55],
    [6, "rest", "Rest day", "Full rest from running. Eat well and hydrate.", null],
    [0, "long", "Long run · 80 min", "Easy long run with the last 10 min at a controlled steady effort (RPE 5–6/10). Stay smooth.", 80],
  ]),
  week(4, "Cutback week: shorter sessions so the body absorbs the first three weeks.", [
    [1, "easy", "Easy run + strides · 35 min", "Short easy run with 4 × 20 s light strides. Keep it relaxed.", 35],
    [2, "tempo", "Tempo · 2 × 6 min", "Warm up 12 min easy. Run 2 × 6 min at a gentle threshold effort (RPE 6/10) with 2 min easy jog between. Cool down 10 min easy.", 40],
    [3, "easy", "Easy run · 30 min", "Very easy recovery run. Keep the effort light the whole way.", 30],
    [5, "intervals", "Sharpener · 6 × 200 m", "Warm up 12 min easy with drills. Run 6 × 200 m at a relaxed fast effort (RPE 7/10) with 200 m slow jog. Cool down 10 min easy.", 35],
    [6, "rest", "Rest day", "Full rest from running. A walk counts as active recovery.", null],
    [0, "long", "Long run · 60 min", "Relaxed long run at easy effort. Finish feeling fresh, not tired.", 60],
  ]),
  week(5, "Back to building: longer tempo, 6 × 800 m at 5K effort, and a long run with pickups.", [
    [1, "easy", "Easy run + strides · 45 min", "Easy running at conversational pace, then 4 × 20 s smooth strides.", 45],
    [2, "tempo", "Tempo · 3 × 8 min", "Warm up 15 min easy. Run 3 × 8 min at a controlled threshold effort (RPE 6–7/10) with 2 min easy jog between. Cool down 10 min easy. Strength after the run if you lift.", 55],
    [3, "easy", "Easy run · 40 min", "Easy recovery run. Keep the effort easy enough to hold a conversation.", 40],
    [5, "intervals", "Track session · 6 × 800 m", "Warm up 15 min easy with drills and strides. Run 6 × 800 m: first 600 m at goal 5K pace, last 200 m faster. 2 min very slow jog between reps. Effort 7–8/10, not all-out. Cool down 10 min easy.", 60],
    [6, "rest", "Rest day", "Full rest from running. Walk a little and stretch.", null],
    [0, "long", "Long run · 85 min + pickups", "Easy long run with 2 × 6 min controlled pickups at RPE 6/10 in the second half. Recover to easy between them.", 85],
  ]),
  week(6, "Race-specific week: 8 × 400 m a touch faster than goal race pace and a 90 min long run.", [
    [1, "easy", "Easy run + strides · 50 min", "Aerobic run at conversational effort, then 4 × 20 s strides. Keep it light.", 50],
    [2, "tempo", "Tempo · 25 min + strides", "Warm up 15 min easy. Hold 25 min at a controlled threshold effort (RPE 6–7/10). Cool down 10 min easy, then 4 × 20 s strides. Strength after the run if you lift.", 55],
    [3, "easy", "Easy run · 40 min", "Easy recovery run. No hard efforts today; let the legs absorb the work.", 40],
    [5, "intervals", "Track session · 8 × 400 m", "Warm up 15 min easy with drills and strides. Run 8 × 400 m slightly faster than goal 1500 m or 5K race pace (RPE 8–9/10) with 90 s easy jog between. Cool down 10 min easy. Strength after the run if you lift.", 55],
    [6, "rest", "Rest day", "Full rest from running. Hydrate, eat well, and sleep well.", null],
    [0, "long", "Long run · 90 min + pickups", "Easy long run with 3 × 6 min controlled pickups at RPE 6/10 in the second half. Keep the pickups smooth, not flat out.", 90],
  ]),
  week(7, "Sharpen: less volume, 4 × 800 m at race effort, and a shorter long run.", [
    [1, "easy", "Easy run + strides · 40 min", "Relaxed easy run with 4 × 20 s strides. Keep the strides crisp.", 40],
    [2, "tempo", "Tempo · 2 × 8 min", "Warm up 15 min easy. Run 2 × 8 min at threshold effort (RPE 6–7/10) with 2 min easy jog between. Cool down 10 min easy.", 45],
    [3, "easy", "Easy run · 35 min", "Short easy run. Stay relaxed and save energy for Friday.", 35],
    [5, "intervals", "Race-pace session · 4 × 800 m", "Warm up 15 min easy with drills and strides. Run 4 × 800 m at race effort (RPE 8/10) with 2–3 min easy jog between. Stay relaxed and smooth. Cool down 10 min easy.", 50],
    [6, "rest", "Rest day", "Full rest from running. Check your race kit and plan race-day breakfast.", null],
    [0, "long", "Long run · 65 min", "Relaxed long run at easy effort, finishing with 4 × 20 s strides.", 65],
  ]),
  week(8, "Race week: short touches, extra rest, then a 1500 m or 5K race or time trial.", [
    [1, "easy", "Easy run + strides · 30 min", "Short easy run with 4 × 20 s relaxed strides. Keep it light.", 30],
    [2, "intervals", "Race-pace touch · 4 × 200 m", "Warm up 15 min easy with drills and strides. Run 4 × 200 m at goal race pace with full easy recovery. Cool down 10 min easy.", 35],
    [3, "easy", "Easy run · 25 min", "Very easy shakeout run. Keep the effort light and your stride loose.", 25],
    [5, "easy", "Shakeout · 20 min", "Very easy run with 4 × 20 s relaxed strides. Finish feeling fresh.", 20],
    [6, "rest", "Rest day", "Rest and prepare your kit, breakfast, and race plan. Get an early night.", null],
    [0, "race", "Race day · 1500 m or 5K", "Warm up 15–20 min easy with drills and strides. Run controlled early, stay relaxed, and build the last lap or kilometre. Effort 8–9/10, not all-out.", 45],
  ]),
];

function defineDemoPlan(
  input: {
    id: string;
    title: string;
    description: string;
    sport: CommunityPlanDetail["sport"];
    goalType: CommunityPlanDetail["goalType"];
    sessionsPerWeek: number;
    level: CommunityPlanDetail["level"];
    tags: string[];
    authorName: string;
    copyCount: number;
    publishedAt: string;
    updatedAt: string;
    weeks: readonly CommunityPlanWeek[];
  },
  options: { demo?: boolean } = {},
): CommunityPlanDetail {
  const structure = { weeks: [...input.weeks] };
  return {
    id: input.id,
    title: input.title,
    description: input.description,
    sport: input.sport,
    goalType: input.goalType,
    weeks: input.weeks.length,
    sessionsPerWeek: input.sessionsPerWeek,
    level: input.level,
    tags: input.tags,
    authorName: input.authorName,
    copyCount: input.copyCount,
    publishedAt: input.publishedAt,
    updatedAt: input.updatedAt,
    structure,
    ...(options.demo === false ? {} : { demo: true }),
  };
}

export const DEMO_COMMUNITY_PLANS: readonly CommunityPlanDetail[] = [
  defineDemoPlan({
    id: "demo-10k-build",
    title: "8-week 10K build",
    description:
      "A calm, steady 10K block: one interval day, one tempo day, easy miles between, and a short taper into race week. Built for runners who can already jog 30 minutes without stopping.",
    sport: "run",
    goalType: "10k",
    sessionsPerWeek: 5,
    level: "intermediate",
    tags: ["10K", "Taper"],
    authorName: "Maya Chen",
    copyCount: 34,
    publishedAt: "2026-12-12T08:00:00.000Z",
    updatedAt: "2026-12-12T08:00:00.000Z",
    weeks: TEN_K_WEEKS,
  }),
  defineDemoPlan({
    id: "demo-half-marathon",
    title: "Half marathon · 12 weeks",
    description:
      "A 12-week half marathon plan with five runs a week, a gradual long-run build to 21 km, cutback weeks every fourth week, and a three-week taper. Tried and tested on a hilly autumn course.",
    sport: "run",
    goalType: "half-marathon",
    sessionsPerWeek: 5,
    level: "intermediate",
    tags: ["Half marathon", "Endurance"],
    authorName: "Jonas Weber",
    copyCount: 52,
    publishedAt: "2026-12-18T09:30:00.000Z",
    updatedAt: "2026-12-20T11:15:00.000Z",
    weeks: HALF_WEEKS,
  }),
  defineDemoPlan({
    id: "demo-5k-beginner",
    title: "5K from zero · 6 weeks",
    description:
      "A gentle first 5K plan for new runners. Three days a week, run-walk intervals at the start, and one easy long run that grows to 6 km before race week.",
    sport: "run",
    goalType: "5k",
    sessionsPerWeek: 3,
    level: "beginner",
    tags: ["5K", "Beginner"],
    authorName: "Priya Nair",
    copyCount: 41,
    publishedAt: "2026-12-08T07:00:00.000Z",
    updatedAt: "2026-12-08T07:00:00.000Z",
    weeks: FIVE_K_WEEKS,
  }),
  defineDemoPlan({
    id: "demo-cycling-base",
    title: "Cycling base · 8 weeks",
    description:
      "An eight-week aerobic base block for road cyclists. Four rides a week with sweet-spot intervals, a growing long ride, a recovery week, and a 100 km goal ride.",
    sport: "ride",
    goalType: "cycling",
    sessionsPerWeek: 4,
    level: "intermediate",
    tags: ["Cycling", "Base"],
    authorName: "Tomas Lind",
    copyCount: 23,
    publishedAt: "2026-12-15T06:45:00.000Z",
    updatedAt: "2026-12-16T10:00:00.000Z",
    weeks: CYCLING_WEEKS,
  }),
];

/**
 * Editorial built-in plans that stay in the public library even when shared
 * storage already has community plans. Read-only, like the demo samples.
 */
export const BUILT_IN_COMMUNITY_PLANS: readonly CommunityPlanDetail[] = [
  defineDemoPlan({
    id: "demo-josh-kerr-training-plan",
    title: "Josh Kerr training plan",
    description:
      "An eight-week 1500 m/5K block inspired by publicly reported training habits of Josh Kerr and coach Danny Mackey: two quality days, easy running between them, a long run with pickups, and strength after hard days. A recreational adaptation for intermediate runners. This is not Josh Kerr's official plan and is not endorsed by him or his team. Scale volume to your own fitness and use effort, not elite paces.",
    sport: "run",
    goalType: "5k",
    sessionsPerWeek: 5,
    level: "intermediate",
    tags: ["1500m", "5K", "Middle distance"],
    authorName: "Zone2 editorial",
    copyCount: 0,
    publishedAt: "2026-12-28T08:00:00.000Z",
    updatedAt: "2026-12-28T08:00:00.000Z",
    weeks: JOSH_KERR_WEEKS,
  }, { demo: false }),
];

export function getDemoCommunityPlan(
  id: string,
): CommunityPlanDetail | null {
  return DEMO_COMMUNITY_PLANS.find((plan) => plan.id === id) ?? null;
}

export function getBuiltInCommunityPlan(
  id: string,
): CommunityPlanDetail | null {
  return BUILT_IN_COMMUNITY_PLANS.find((plan) => plan.id === id) ?? null;
}

export function demoCommunityPlanSessionCounts(): Record<string, number> {
  return Object.fromEntries(
    DEMO_COMMUNITY_PLANS.map((plan) => [
      plan.id,
      countCommunityPlanSessions(plan.structure),
    ]),
  );
}
