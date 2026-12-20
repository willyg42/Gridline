package server

import (
	"context"
	"errors"
	"fmt"
	"path"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A result too large for one file (Snowflake writes at most 5 GB as one) is
// written as parts, one after another, each a range of the ordered rows, so the
// order a person sorted by holds across the files. See "Splitting a result into
// parts" in docs/staged-exports-design.md. An export starts as one file; only
// when that write fails, and the result is large enough to be the cause, does it
// start again as parts. Results that fit one file are unchanged.

// These are variables so a test can use small numbers.
var (
	// stagedSplitMinRows is the smallest result worth retrying as parts: below
	// it a single file cannot reach the limit unless rows are huge, and a retry
	// would not help.
	stagedSplitMinRows int64 = 500_000
	// stagedFirstPartRows is the size of the first part; later parts are sized
	// from what the earlier ones weighed.
	stagedFirstPartRows int64 = 1_000_000
	stagedMinPartRows   int64 = 50_000
	// A result of at least stagedProbeMinRows rows is first sampled: its first
	// stagedProbeRows rows are written and weighed, and if the whole result
	// would be over stagedProbeLimit bytes it is written as parts straight
	// away instead of failing a 5 GB write first.
	stagedProbeMinRows int64 = 5_000_000
	stagedProbeRows    int64 = 100_000
	stagedProbeLimit   int64 = 4 << 30
)

// stagedPartTargetBytes is the size a part is aimed at, well under the 5 GB one
// file may hold, because rows vary in size.
const stagedPartTargetBytes = 3 << 30

// stagedPartFileName names part number part of a file: "name-part-002.csv".
func stagedPartFileName(fileName string, part int) string {
	extension := path.Ext(fileName)
	return fmt.Sprintf("%s-part-%03d%s", strings.TrimSuffix(fileName, extension), part, extension)
}

// stagedProbeFileName names the sample file: "name-probe.csv".
func stagedProbeFileName(fileName string) string {
	extension := path.Ext(fileName)
	return strings.TrimSuffix(fileName, extension) + "-probe" + extension
}

// nextPartRows sizes the next part from the bytes per row of the parts written
// so far.
func nextPartRows(written, bytes int64) int64 {
	if written <= 0 || bytes <= 0 {
		return stagedFirstPartRows
	}
	perRow := float64(bytes) / float64(written)
	rows := int64(float64(stagedPartTargetBytes) / perRow)
	return max(stagedMinPartRows, min(rows, 50_000_000))
}

func filesSize(files []model.StagedFile) int64 {
	total := int64(0)
	for _, file := range files {
		total += file.Size
	}
	return total
}

// splitAfterFailure restarts a failed single-file write as parts, when the
// result is large enough and ordered. ok is false when it does not apply, and
// the caller then fails the job as before.
func (store *stagedExportStore) splitAfterFailure(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, bool, error) {
	if job.PartRows != 0 || job.Rows < stagedSplitMinRows {
		return job, false, nil
	}
	next := job
	next.PartRows, next.Part, next.Written = min(stagedFirstPartRows, job.Rows), 0, 0
	// The failed single file may have left a partial file behind.
	if err := exporter.RemoveStagedFiles(ctx, job.ID); err != nil {
		store.logger.Error("remove staged export files", "error", err)
	}
	result, err := store.startPart(ctx, exporter, next, false)
	if errors.Is(err, model.ErrStagedNotSplittable) {
		return store.renumber(ctx, exporter, job)
	}
	return result, true, err
}

// partFinished records a finished part, and starts the next or ends the job.
func (store *stagedExportStore) partFinished(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, error) {
	files, err := exporter.StagedFiles(ctx, job.ID)
	if err != nil {
		return job, err
	}
	next := job
	next.Written = min(job.Written+job.PartRows, job.Rows)
	if next.Written < job.Rows {
		next.PartRows = nextPartRows(next.Written, filesSize(files))
		return store.startPart(ctx, exporter, next, false)
	}
	return store.ready(ctx, job, files)
}

// retryPart retries a failed part at half the size, once.
func (store *stagedExportStore) retryPart(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, bool, error) {
	if job.PartRows == 0 || job.Halved || job.PartRows/2 < stagedMinPartRows {
		return job, false, nil
	}
	next := job
	next.PartRows, next.Halved = job.PartRows/2, true
	result, err := store.startPart(ctx, exporter, next, true)
	return result, true, err
}

// startPart claims the next part (or, for a retry, the same one) and submits
// its copy. The claim moves the job to splitting, which only one instance wins.
func (store *stagedExportStore) startPart(ctx context.Context, exporter model.StagedExporter, job model.StagedExport, retry bool) (model.StagedExport, error) {
	next := job
	if !retry {
		next.Part = job.Part + 1
	}
	next.Phase, next.QueryID = model.StagedSplitting, ""
	if won, err := store.claim(ctx, &next, model.StagedWriting); err != nil || !won {
		if err != nil {
			return job, err
		}
		return next, nil
	}
	return store.submitClaimed(ctx, exporter, job, next, model.StagedWrite{
		JobID: job.ID, Spec: job.Spec, ResultID: job.ResultID, Format: job.Format, RowLimit: job.RowLimit,
		FileName: stagedPartFileName(job.FileName, next.Part),
		FromRow:  next.Written, ToRow: min(next.Written+next.PartRows, job.Rows), Numbered: job.Numbered,
	})
}

// submitClaimed submits the copy for a step this instance has claimed (the job
// is in the splitting phase) and moves the job on to writing.
func (store *stagedExportStore) submitClaimed(ctx context.Context, exporter model.StagedExporter, job, next model.StagedExport, write model.StagedWrite) (model.StagedExport, error) {
	copyID, err := exporter.WriteStagedExport(ctx, write)
	if err != nil {
		if errors.Is(err, model.ErrStagedNotSplittable) {
			// Put the job back as it was, for the caller to fail it.
			back := next
			back.Phase = model.StagedWriting
			if _, claimErr := store.claim(ctx, &back, model.StagedSplitting); claimErr != nil {
				return job, claimErr
			}
			return back, err
		}
		return store.finish(ctx, exporter, next, model.StagedFailed, stagedWriteFailed, err.Error())
	}
	claimed := next
	claimed.Phase, claimed.QueryID = model.StagedWriting, copyID
	if _, err := store.repository.Advance(ctx, claimed, model.StagedSplitting); err != nil {
		return next, err
	}
	return claimed, nil
}

// renumber runs the export's query again with a row number added, for a result
// that had no order to cut parts by. It is only done once a single file has
// already failed, so exports that fit one file never pay for the number.
func (store *stagedExportStore) renumber(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, bool, error) {
	if job.Numbered {
		return job, false, nil
	}
	next := job
	next.Phase, next.QueryID, next.ResultID, next.Numbered = model.StagedQuerying, "", "", true
	next.PartRows, next.Part, next.Written = 0, 0, 0
	if won, err := store.claim(ctx, &next, model.StagedWriting); err != nil || !won {
		return next, err == nil, err
	}
	queryID, err := exporter.StartStagedExport(pinnedContext(ctx, job.AsOf), job.Spec, job.RowLimit, true)
	if err != nil {
		failed, finishErr := store.finish(ctx, exporter, next, model.StagedFailed, stagedQueryFailed, err.Error())
		return failed, true, finishErr
	}
	claimed := next
	claimed.QueryID = queryID
	if _, err := store.repository.Advance(ctx, claimed, model.StagedQuerying); err != nil {
		return next, true, err
	}
	return claimed, true, nil
}

// probeFinished reads the sample's size, removes the sample, and starts the real
// write: as parts when the whole result would not fit one file, as one file
// otherwise (also when the sample could not be written). Only one instance wins
// the claim, so only it removes the sample and submits the copy.
func (store *stagedExportStore) probeFinished(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, error) {
	files, err := exporter.StagedFiles(ctx, job.ID)
	if err != nil {
		return job, err
	}
	sample := filesSize(files)
	next := job
	next.Probing, next.Phase, next.QueryID = false, model.StagedSplitting, ""
	projected := float64(sample) / float64(stagedProbeRows) * float64(job.Rows)
	inParts := sample > 0 && int64(projected) > stagedProbeLimit
	if inParts {
		next.PartRows, next.Part, next.Written = min(nextPartRows(stagedProbeRows, sample), job.Rows), 1, 0
	}
	if won, err := store.claim(ctx, &next, model.StagedWriting); err != nil || !won {
		if err != nil {
			return job, err
		}
		return next, nil
	}
	if err := exporter.RemoveStagedFiles(ctx, job.ID); err != nil {
		store.logger.Error("remove staged export sample", "error", err)
	}
	write := model.StagedWrite{JobID: job.ID, Spec: job.Spec, ResultID: job.ResultID, Format: job.Format, RowLimit: job.RowLimit, FileName: job.FileName}
	store.logger.Info("staged export sampled", "person", job.Owner, "rows", job.Rows, "sampleBytes", sample, "projectedBytes", int64(projected), "inParts", inParts, "partRows", next.PartRows)
	if inParts {
		write.FileName = stagedPartFileName(job.FileName, next.Part)
		write.FromRow, write.ToRow = 0, min(next.PartRows, job.Rows)
	}
	return store.submitClaimed(ctx, exporter, job, next, write)
}
