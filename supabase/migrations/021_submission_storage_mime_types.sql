-- Keep the object bucket aligned with the supported submission formats.
-- 50 MB is the bucket ceiling; the app and submit_assignment enforce 10 MB
-- for non-video files and 50 MB for video.
update storage.buckets
set file_size_limit = 52428800,
    allowed_mime_types = array[
      'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
      'application/pdf',
      'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'video/mp4', 'video/quicktime',
      'application/zip', 'application/x-zip-compressed'
    ]::text[]
where id = 'submission-files';

do $$
begin
  if not exists (select 1 from storage.buckets where id = 'submission-files') then
    raise exception 'Missing submission-files storage bucket';
  end if;
end $$;
