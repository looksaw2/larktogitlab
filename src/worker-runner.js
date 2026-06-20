export async function runWorkerOnce({ repository, syncService, workerId = `worker-${process.pid}` }) {
  const tasks = await repository.pickPendingTasks({
    limit: Number(process.env.SYNC_WORKER_BATCH_SIZE ?? 10),
    workerId
  });

  for (const task of tasks) {
    try {
      await syncService.syncRecord({
        eventId: task.eventId,
        appToken: task.appToken,
        tableId: task.tableId,
        recordId: task.recordId
      });
      await repository.markTaskSuccess(task.id);
    } catch (error) {
      await repository.markTaskFailed(task.id, error);
      console.error(JSON.stringify({
        level: 'error',
        message: 'sync task failed',
        taskId: task.id,
        error: error.message
      }));
    }
  }

  return tasks.length;
}
