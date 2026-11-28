import type { createAdminClient } from "../src/lib/supabase/admin";

type Admin = NonNullable<ReturnType<typeof createAdminClient>>;

/** Set ids of every course lesson and of the curated learning paths owned by the seed account. */
export async function systemCardSetIds(supabase: Admin): Promise<string[]> {
  const [lessons, paths] = await Promise.all([
    supabase.from("course_lessons").select("set_id"),
    supabase.from("learning_paths").select("id").eq("owner_id", process.env.SEED_CONTENT_OWNER_ID ?? ""),
  ]);
  if (lessons.error || paths.error) throw new Error(lessons.error?.message ?? paths.error?.message);
  const pathItems = paths.data.length ? await supabase.from("path_items").select("set_id").in("path_id", paths.data.map(({ id }) => id)) : { data: [], error: null };
  if (pathItems.error) throw new Error(pathItems.error.message);
  return [...new Set([...lessons.data.map((lesson) => lesson.set_id), ...pathItems.data.map((item) => item.set_id)])];
}
