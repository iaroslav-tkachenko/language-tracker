import type { createClient } from "@/lib/supabase/server";

const pageSize = 1000;

export async function readStudyEntries(
  supabase: Awaited<ReturnType<typeof createClient>>,
  boardId: string,
) {
  const entries = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("study_entries")
      .select("id, study_date, duration_minutes, activity_type_id")
      .eq("board_id", boardId)
      .order("study_date")
      .order("created_at")
      .order("id")
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    entries.push(...data);
    if (data.length < pageSize) return { data: entries, error: null };
  }
}
