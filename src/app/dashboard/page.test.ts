import { createClient } from "@supabase/supabase-js";
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import CefrPage from "@/app/cefr/page";
import DashboardPage from "@/app/dashboard/page";
import StatisticsPage from "@/app/statistics/page";
import { calculateStudyTimeForecast } from "@/lib/cefr/study-time";
import { shiftDate } from "@/lib/dates/study-calendar";
import type { Database } from "@/lib/database.types";
import {
  calculateStudyStatistics,
  type StudyStatisticsEntry,
} from "@/lib/statistics/study-statistics";
import { createClient as createServerClient } from "@/lib/supabase/server";

vi.mock("@/lib/env", () => ({ isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/components/boards/board-workspace", () => ({
  BoardWorkspace: () => null,
}));
vi.mock("@/components/cefr/cefr-history-workspace", () => ({
  CefrHistoryWorkspace: () => null,
}));
vi.mock("@/components/statistics/statistics-workspace", () => ({
  StatisticsWorkspace: () => null,
}));
vi.mock("@/components/vocabulary/vocabulary-workspace", () => ({
  VocabularyWorkspace: () => null,
}));

const today = "2026-12-20";
const board = { id: "german", name: "German" };
const level = { id: "b2", level: "B2", effective_date: "2026-11-15" } as const;
const searchParams = Promise.resolve({
  board: board.id,
  date: today,
  today,
});

type StudyRow = Pick<
  Database["public"]["Tables"]["study_entries"]["Row"],
  "id" | "study_date" | "duration_minutes" | "activity_type_id"
>;

function mockSupabase(studyRows: StudyRow[]) {
  const studyOffsets: number[] = [];
  const supabase = createClient<Database>(
    "http://localhost:54321",
    "test-key",
    {
      auth: { persistSession: false },
      global: {
        fetch: async (input) => {
          const url = new URL(String(input));
          const offset = Number(url.searchParams.get("offset") ?? 0);
          const limit = Math.min(
            Number(url.searchParams.get("limit") ?? 1000),
            1000,
          );
          switch (url.pathname.split("/").at(-1)) {
            case "language_boards":
              return Response.json([board]);
            case "cefr_level_events":
              return Response.json([level]);
            case "study_entries":
              expect(url.searchParams.get("board_id")).toBe("eq.german");
              expect(url.searchParams.get("order")).toBe(
                "study_date.asc,created_at.asc,id.asc",
              );
              studyOffsets.push(offset);
              return Response.json(studyRows.slice(offset, offset + limit));
            default:
              return Response.json([]);
          }
        },
      },
    },
  );
  vi.spyOn(supabase.auth, "getClaims").mockResolvedValue({
    data: {
      claims: {
        iss: "http://localhost:54321/auth/v1",
        sub: "test-user",
        aud: "authenticated",
        exp: 1,
        iat: 0,
        role: "authenticated",
        aal: "aal1",
        session_id: "test-session",
      },
      header: { alg: "HS256", kid: "test-key", typ: "JWT" },
      signature: new Uint8Array(),
    },
    error: null,
  });
  vi.mocked(createServerClient).mockResolvedValue(supabase);
  return studyOffsets;
}

describe("Study Time history", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    {
      sessionsPerDay: (day: number) => (day < 258 || day >= 371 ? 3 : 2),
      yearSessions: 949,
    },
    { sessionsPerDay: () => 3, yearSessions: 1062 },
  ])(
    "includes all $yearSessions sessions in the selected year",
    async ({ sessionsPerDay, yearSessions }) => {
      const studyRows = Array.from({ length: 378 }, (_, day) =>
        Array.from({ length: sessionsPerDay(day) }, (_, session) => ({
          id: `${day}-${session}`,
          study_date: shiftDate(today, day - 377),
          duration_minutes: 20,
          activity_type_id: "anki",
        })),
      ).flat();
      const futureEntry = {
        id: "future",
        study_date: shiftDate(today, 2),
        duration_minutes: 90,
        activity_type_id: "anki",
      };
      studyRows.push(futureEntry);
      const studyOffsets = mockSupabase(studyRows);

      const dashboard = (await DashboardPage({
        searchParams,
      })) as ReactElement<{
        entries: StudyStatisticsEntry[];
        studyTimeForecast: ReturnType<typeof calculateStudyTimeForecast>;
      }>;
      const { entries, studyTimeForecast } = dashboard.props;
      expect(studyOffsets).toEqual([0, 1000]);
      expect(entries).toHaveLength(studyRows.length);
      expect(calculateStudyStatistics(entries, 2026, today)).toMatchObject({
        selectedYearTotal: yearSessions * 20 + 90,
        selectedYearActiveDays: 354,
        currentDayTotal: 60,
        currentStreak: 378,
        longestStreak: 378,
      });
      expect(studyTimeForecast).toMatchObject({
        sevenDayPace: { entryDays: 7, totalMinutes: 420 },
        thirtyDayPace: { entryDays: 30 },
      });

      const levelPage = (await CefrPage({ searchParams })) as ReactElement<{
        entries: StudyStatisticsEntry[];
      }>;
      expect(levelPage.props.entries).toHaveLength(entries.length);
      expect(
        calculateStudyTimeForecast({
          entries: levelPage.props.entries,
          todayKey: today,
          currentLevel: {
            level: level.level,
            effectiveDate: level.effective_date,
          },
        }),
      ).toEqual(studyTimeForecast);

      const statistics = (await StatisticsPage({
        searchParams,
      })) as ReactElement<{
        entries: StudyStatisticsEntry[];
      }>;
      expect(
        calculateStudyStatistics(statistics.props.entries, 2026, today),
      ).toEqual(calculateStudyStatistics(entries, 2026, today));
      expect(studyOffsets).toEqual([0, 1000, 0, 1000, 0, 1000]);

      studyRows.splice(-1, 0, {
        id: "new-session",
        study_date: today,
        duration_minutes: 25,
        activity_type_id: "anki",
      });
      const updatedDashboard = (await DashboardPage({
        searchParams,
      })) as typeof dashboard;
      expect(
        calculateStudyStatistics(updatedDashboard.props.entries, 2026, today),
      ).toMatchObject({
        selectedYearTotal: yearSessions * 20 + 90 + 25,
        currentDayTotal: 85,
        currentStreak: 378,
        longestStreak: 378,
      });
      expect(updatedDashboard.props.studyTimeForecast).toMatchObject({
        sevenDayPace: { entryDays: 7, totalMinutes: 445 },
      });
    },
  );
});
