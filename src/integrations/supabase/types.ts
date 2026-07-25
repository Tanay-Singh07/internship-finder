export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      listings: {
        Row: {
          apply_url: string | null
          company: string | null
          created_at: string
          id: string
          jd_text: string | null
          match_rationale: string | null
          match_score: number | null
          received_at: string
          score_prompt_version: string | null
          source_platform: string
          status: Database["public"]["Enums"]["listing_status"]
          stipend_text: string | null
          title: string
          triage_label: Database["public"]["Enums"]["triage_label"] | null
          triage_prompt_version: string | null
          triage_rationale: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          apply_url?: string | null
          company?: string | null
          created_at?: string
          id?: string
          jd_text?: string | null
          match_rationale?: string | null
          match_score?: number | null
          received_at?: string
          score_prompt_version?: string | null
          source_platform?: string
          status?: Database["public"]["Enums"]["listing_status"]
          stipend_text?: string | null
          title: string
          triage_label?: Database["public"]["Enums"]["triage_label"] | null
          triage_prompt_version?: string | null
          triage_rationale?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          apply_url?: string | null
          company?: string | null
          created_at?: string
          id?: string
          jd_text?: string | null
          match_rationale?: string | null
          match_score?: number | null
          received_at?: string
          score_prompt_version?: string | null
          source_platform?: string
          status?: Database["public"]["Enums"]["listing_status"]
          stipend_text?: string | null
          title?: string
          triage_label?: Database["public"]["Enums"]["triage_label"] | null
          triage_prompt_version?: string | null
          triage_rationale?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      ingestion_state: {
        Row: {
          last_internal_date: number
          last_message_id: string | null
          last_run_at: string | null
          last_run_error: string | null
          last_run_status: string | null
          listings_ingested: number
          messages_seen: number
          platform: string
          updated_at: string
          user_id: string
        }
        Insert: {
          last_internal_date?: number
          last_message_id?: string | null
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_status?: string | null
          listings_ingested?: number
          messages_seen?: number
          platform: string
          updated_at?: string
          user_id: string
        }
        Update: {
          last_internal_date?: number
          last_message_id?: string | null
          last_run_at?: string | null
          last_run_error?: string | null
          last_run_status?: string | null
          listings_ingested?: number
          messages_seen?: number
          platform?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      gmail_credentials: {
        Row: {
          access_token: string | null
          access_token_expires_at: string | null
          connected_at: string
          google_email: string | null
          refresh_token: string
          scope: string
          updated_at: string
          user_id: string
        }
        Insert: {
          access_token?: string | null
          access_token_expires_at?: string | null
          connected_at?: string
          google_email?: string | null
          refresh_token: string
          scope: string
          updated_at?: string
          user_id: string
        }
        Update: {
          access_token?: string | null
          access_token_expires_at?: string | null
          connected_at?: string
          google_email?: string | null
          refresh_token?: string
          scope?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      listing_status: "New" | "Reviewed" | "Applied" | "Skipped"
      triage_label: "Likely" | "Unlikely" | "Unknown"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      listing_status: ["New", "Reviewed", "Applied", "Skipped"],
      triage_label: ["Likely", "Unlikely", "Unknown"],
    },
  },
} as const
