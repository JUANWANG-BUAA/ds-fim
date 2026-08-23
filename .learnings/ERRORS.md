# Errors

Command failures and integration errors.

---

## [ERR-20260823-001] web_run_result_shape

**Logged**: 2026-08-23T12:48:00+08:00
**Priority**: low
**Status**: pending
**Area**: infra

### Summary
The web-search connector result did not expose the assumed `content` array shape.

### Error
```
TypeError: Cannot read properties of undefined (reading 'map')
```

### Context
- Operation: collect official competitor documentation.
- The wrapper accessed `result.content.map(...)`; the returned value used a different shape.
- No project data or secrets were included.

### Suggested Fix
Inspect and serialize the connector response directly before accessing nested fields.

### Metadata
- Reproducible: unknown
- Related Files: none

---
