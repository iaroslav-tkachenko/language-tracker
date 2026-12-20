import { redirect } from "next/navigation";

import { BoardWorkspace } from "@/components/boards/board-workspace";
import { DashboardDateBootstrap } from "@/components/boards/dashboard-date-bootstrap";
import { FirstBoardOnboarding } from "@/components/boards/first-board-onboarding";
import { VocabularyWorkspace } from "@/components/vocabulary/vocabulary-workspace";
import { isCefrLevel } from "@/lib/cefr/reference";
import { calculateStudyTimeForecast } from "@/lib/cefr/study-time";
import { calculateVocabularyForecast } from "@/lib/cefr/vocabulary";
import { isSupabaseConfigured } from "@/lib/env";
import { readStudyEntries } from "@/lib/supabase/read-study-entries";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type DashboardPageProps = {
  searchParams: Promise<{
    board?: string;
    date?: string;
    today?: string;
    tracker?: string;
  }>;
};

function isDateKey(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  if (!isSupabaseConfigured()) redirect("/demo");

  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims?.sub) redirect("/sign-in");

  const { data: boards, error } = await supabase
    .from("language_boards")
    .select("id, name")
    .is("archived_at", null)
    .order("position")
    .order("created_at");

  if (error) {
    console.error("Supabase board read failed", {
      code: error.code,
      message: error.message,
    });
    throw new Error("Language boards could not be loaded.");
  }

  if (boards.length === 0) return <FirstBoardOnboarding />;

  const {
    board: requestedBoardId,
    date: requestedDate,
    today: localToday,
    tracker: requestedTracker,
  } = await searchParams;
  const selectedBoard =
    boards.find((board) => board.id === requestedBoardId) ?? boards[0];
  const tracker = requestedTracker === "vocabulary" ? "vocabulary" : "study";

  if (!isDateKey(requestedDate) || !isDateKey(localToday)) {
    return (
      <DashboardDateBootstrap
        boardId={selectedBoard.id}
        tracker={tracker === "vocabulary" ? "vocabulary" : undefined}
      />
    );
  }

  const year = Number(requestedDate.slice(0, 4));

  const currentCefrLevelResult = await supabase
    .from("cefr_level_events")
    .select("id, level, effective_date")
    .eq("board_id", selectedBoard.id)
    .lte("effective_date", localToday)
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (currentCefrLevelResult.error) {
    console.error("Supabase CEFR current level read failed", {
      code: currentCefrLevelResult.error.code,
      message: currentCefrLevelResult.error.message,
    });
    throw new Error("Language level could not be loaded.");
  }

  const hasCurrentCefrLevel = currentCefrLevelResult.data !== null;
  const currentCefrLevel =
    currentCefrLevelResult.data &&
    isCefrLevel(currentCefrLevelResult.data.level)
      ? {
          level: currentCefrLevelResult.data.level,
          effectiveDate: currentCefrLevelResult.data.effective_date,
        }
      : null;

  if (tracker === "vocabulary") {
    const { data: vocabularyTotals, error: vocabularyError } = await supabase
      .from("vocabulary_daily_totals")
      .select("id, study_date, words_learned")
      .eq("board_id", selectedBoard.id)
      .order("study_date");

    if (vocabularyError) {
      console.error("Supabase vocabulary workspace read failed", {
        code: vocabularyError.code,
        message: vocabularyError.message,
      });
      throw new Error("Vocabulary could not be loaded.");
    }

    return (
      <VocabularyWorkspace
        boards={boards}
        selectedBoard={selectedBoard}
        totals={vocabularyTotals.map((total) => ({
          id: total.id,
          studyDate: total.study_date,
          wordsLearned: total.words_learned,
        }))}
        selectedDate={requestedDate}
        year={year}
        todayKey={localToday}
        hasCurrentCefrLevel={hasCurrentCefrLevel}
        vocabularyForecast={calculateVocabularyForecast({
          currentLevel: currentCefrLevel,
          todayKey: localToday,
          entries: vocabularyTotals.map((total) => ({
            studyDate: total.study_date,
            wordsLearned: total.words_learned,
          })),
        })}
      />
    );
  }

  const [activitiesResult, entriesResult] = await Promise.all([
    supabase
      .from("activity_types")
      .select("id, name, system_key, archived_at")
      .order("position")
      .order("created_at"),
    readStudyEntries(supabase, selectedBoard.id),
  ]);

  if (activitiesResult.error || entriesResult.error) {
    console.error("Supabase board workspace read failed", {
      activities: activitiesResult.error?.message,
      entries: entriesResult.error?.message,
    });
    throw new Error("The language board could not be loaded.");
  }

  const entries = entriesResult.data.map((entry) => ({
    id: entry.id,
    studyDate: entry.study_date,
    durationMinutes: entry.duration_minutes,
    activityTypeId: entry.activity_type_id,
  }));

  return (
    <BoardWorkspace
      boards={boards}
      selectedBoard={selectedBoard}
      activities={activitiesResult.data.map((activity) => ({
        id: activity.id,
        name: activity.name,
        systemKey: activity.system_key,
        archived: activity.archived_at !== null,
      }))}
      entries={entries}
      selectedDate={requestedDate}
      year={year}
      todayKey={localToday}
      hasCurrentCefrLevel={hasCurrentCefrLevel}
      studyTimeForecast={calculateStudyTimeForecast({
        currentLevel: currentCefrLevel,
        todayKey: localToday,
        entries,
      })}
    />
  );
}
