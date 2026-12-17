-- 与应用写入互斥。旧资料必须先另行备份并确认清空。
LOCK TABLE public.knowledge_chunk_vectors, public.knowledge_chunks,
  public.knowledge_document_versions, public.knowledge_documents,
  public.knowledge_jobs, public.knowledge_operations,
  public.knowledge_vector_profiles IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT FROM public.knowledge_chunk_vectors)
    OR EXISTS (SELECT FROM public.knowledge_chunks)
    OR EXISTS (SELECT FROM public.knowledge_document_versions)
    OR EXISTS (SELECT FROM public.knowledge_documents)
    OR EXISTS (SELECT FROM public.knowledge_jobs)
    OR EXISTS (SELECT FROM public.knowledge_operations)
    OR EXISTS (SELECT FROM public.knowledge_vector_profiles)
  THEN
    RAISE EXCEPTION '0022 旧知识库非空，请先备份并确认清理范围';
  END IF;
END $$;
--> statement-breakpoint
-- 同一语句处理互相引用的旧版本和资料，拒绝删除其他依赖。
DROP TABLE public.knowledge_chunk_vectors, public.knowledge_chunks,
  public.knowledge_document_versions, public.knowledge_documents,
  public.knowledge_jobs, public.knowledge_operations,
  public.knowledge_vector_profiles RESTRICT;
