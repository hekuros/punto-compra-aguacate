import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = "https://cccyiqkpvkzetqynktqc.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_IrDvqMkP-23kVL1YldQgng_GPPmlduJ";

export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);