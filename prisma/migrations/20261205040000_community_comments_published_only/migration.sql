-- Auditoría run-7 R7-07: los comentarios de una publicación retirada por
-- moderación seguían legibles con el UUID de la publicación. Solo una
-- publicación publicada muestra sus comentarios (igual que community_post_get).

CREATE OR REPLACE FUNCTION community_comments_for_post(p_post_id UUID, p_limit INTEGER, p_offset INTEGER)
  RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'items', COALESCE((SELECT jsonb_agg(item ORDER BY (item->>'createdAt') ASC) FROM (
      SELECT jsonb_build_object(
        'id', c.id,
        'postId', c.post_id,
        'authorUserId', c.author_user_id,
        'authorName', c.author_name,
        'body', c.body,
        'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      ) AS item
      FROM "community_comments" c
      JOIN "community_posts" p ON p.id = c.post_id AND p.status = 'published'
      WHERE c.post_id = p_post_id
      ORDER BY c.created_at ASC
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50)
      OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) page), '[]'::jsonb),
    'total', (SELECT count(*) FROM "community_comments" c
               JOIN "community_posts" p ON p.id = c.post_id AND p.status = 'published'
              WHERE c.post_id = p_post_id)
  );
$$;
REVOKE ALL ON FUNCTION community_comments_for_post(UUID, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION community_comments_for_post(UUID, INTEGER, INTEGER) TO adoptafacil_app;
