import { Select } from "@/components/ui";
import { requireWorkspace } from "@/lib/auth";

export async function EntitySelect({ name = "entity_id" }: { name?: string }) {
  const { supabase } = await requireWorkspace();
  const { data } = await supabase.from("entities").select("id, name").is("archived_at", null).order("name");
  return (
    <Select name={name} required defaultValue={data?.[0]?.id}>
      {(data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
    </Select>
  );
}
