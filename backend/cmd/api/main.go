package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/nexus-collab/backend/internal/config"
	"github.com/nexus-collab/backend/internal/db"
	"github.com/nexus-collab/backend/internal/gitclient"
	"github.com/nexus-collab/backend/internal/server"
	"github.com/nexus-collab/backend/internal/storage"
	"github.com/nexus-collab/backend/internal/worker"
	"github.com/nexus-collab/backend/internal/ws"
)

func main() {
	cfg := config.Load()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	pool, err := db.Connect(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database connection failed: %v", err)
	}
	defer pool.Close()

	if err := db.RunMigrations(ctx, pool); err != nil {
		log.Fatalf("database migrations failed: %v", err)
	}

	store := storage.NewStore(cfg)
	bucketCtx, bucketCancel := context.WithTimeout(ctx, 3*time.Second)
	if err := store.EnsureBucket(bucketCtx); err != nil {
		localDir := filepath.Join(".", "data", "storage")
		localPublic := fmt.Sprintf("http://localhost:%s/api/v1/local-storage/object", cfg.Port)
		if lerr := store.EnableLocalFallback(localDir, localPublic, cfg.JWTSecret); lerr != nil {
			log.Printf("warning: object storage bucket check failed (%v) and local fallback init failed: %v", err, lerr)
		} else {
			log.Printf("object storage MinIO/R2 offline (%v); local disk storage fallback enabled at %s", err, localDir)
		}
	}
	bucketCancel()

	git := gitclient.New(cfg.GiteaURL, cfg.GiteaAdminToken)
	hub := ws.NewHub()
	worker.StartReminderLoop(ctx, pool, hub)

	app := server.NewApp(cfg, pool, store, hub, git)

	go func() {
		log.Printf("Nexus API listening on :%s", cfg.Port)
		if err := app.Listen(":" + cfg.Port); err != nil {
			log.Printf("server stopped: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, os.Interrupt, syscall.SIGTERM)
	<-sigCh

	log.Println("shutting down gracefully...")
	cancel()
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	_ = app.ShutdownWithContext(shutdownCtx)
}
