defmodule LiveVue.SSR.QuickBEAMTest do
  use ExUnit.Case, async: false

  alias LiveVue.SSR.QuickBEAM, as: QuickBEAMRenderer

  @moduletag :quickbeam_ssr
  @test_server_path Path.expand("support/ssr_test_server_quickbeam.js", __DIR__)

  describe "render/3 with QuickBEAM runtime" do
    setup do
      {:ok, rt} = QuickBEAM.start(name: QuickBEAMRenderer)

      bundle = File.read!(@test_server_path)
      bridged = bundle <> "\nglobalThis.render = render;\n"
      :ok = QuickBEAM.load_module(rt, "server", bridged)

      on_exit(fn ->
        try do
          QuickBEAM.stop(rt)
        catch
          :exit, _ -> :ok
        end
      end)

      :ok
    end

    test "renders component and returns HTML" do
      result = QuickBEAMRenderer.render("TestComponent", %{"count" => 42}, %{})

      assert is_binary(result)
      assert result =~ "SSR Rendered: TestComponent"
    end

    test "passes props to the render function" do
      result = QuickBEAMRenderer.render("MyComponent", %{"name" => "John", "age" => 30}, %{})

      assert result =~ "John"
      assert result =~ "30"
    end

    test "passes slots to the render function" do
      result = QuickBEAMRenderer.render("SlotComponent", %{}, %{"default" => "<p>Content</p>"})

      assert result =~ "Content"
    end

    test "handles preload links delimiter" do
      result = QuickBEAMRenderer.render("WithPreloadLinks", %{}, %{})

      assert result =~ "<link"
      assert result =~ "<!-- preload -->"
    end

    test "raises on render error" do
      assert_raise RuntimeError, ~r/QuickBEAM SSR render failed/, fn ->
        QuickBEAMRenderer.render("Error", %{}, %{})
      end
    end
  end

  describe "minified ESM bundles, pooling, and timeouts" do
    setup do
      prev_filepath = Application.get_env(:live_vue, :ssr_filepath)
      prev_config = Application.get_env(:live_vue, QuickBEAMRenderer)

      tmp_dir = Path.join(System.tmp_dir!(), "live_vue_qb_#{System.unique_integer([:positive])}")
      File.mkdir_p!(tmp_dir)

      on_exit(fn ->
        if prev_filepath == nil do
          Application.delete_env(:live_vue, :ssr_filepath)
        else
          Application.put_env(:live_vue, :ssr_filepath, prev_filepath)
        end

        if prev_config == nil do
          Application.delete_env(:live_vue, QuickBEAMRenderer)
        else
          Application.put_env(:live_vue, QuickBEAMRenderer, prev_config)
        end

        File.rm_rf!(tmp_dir)
      end)

      %{tmp_dir: tmp_dir}
    end

    test "supports minified ESM exports like `export { r as render }`", %{tmp_dir: tmp_dir} do
      bundle_path = Path.join(tmp_dir, "minified.mjs")

      File.write!(bundle_path, """
      const r = (name, props, slots) => `<div data-name="${name}">${props.msg || ""}${slots.default || ""}</div>`;
      const unused = 123;
      export { unused as meta, r as render };
      """)

      Application.put_env(:live_vue, :ssr_filepath, bundle_path)
      start_supervised!(QuickBEAMRenderer)

      html = QuickBEAMRenderer.render("MiniComp", %{"msg" => "hello"}, %{"default" => "!"})
      assert html == ~s|<div data-name="MiniComp">hello!</div>|
    end

    test "supports pool_size > 1 with concurrent renders", %{tmp_dir: tmp_dir} do
      bundle_path = Path.join(tmp_dir, "pooled.mjs")

      File.write!(bundle_path, """
      const workerId = Math.random().toString(36).slice(2, 8);
      const r = (name, props) => `${name}:${props.idx}:${workerId}`;
      export { r as render };
      """)

      Application.put_env(:live_vue, :ssr_filepath, bundle_path)
      spec = QuickBEAMRenderer.child_spec(pool_size: 2, memory_limit: 64 * 1024 * 1024)
      assert spec.type == :supervisor

      start_supervised!(spec)

      results =
        1..6
        |> Task.async_stream(fn i -> QuickBEAMRenderer.render("Counter", %{"idx" => i}, %{}) end)
        |> Enum.map(fn {:ok, res} -> res end)

      worker_ids = results |> Enum.map(&(&1 |> String.split(":") |> List.last())) |> Enum.uniq()
      assert length(results) == 6
      assert length(worker_ids) == 2
    end

    test "enforces JS execution timeout when configured", %{tmp_dir: tmp_dir} do
      bundle_path = Path.join(tmp_dir, "timeout.mjs")

      File.write!(bundle_path, """
      const r = () => { while (true) {} };
      export { r as render };
      """)

      Application.put_env(:live_vue, :ssr_filepath, bundle_path)
      start_supervised!({QuickBEAMRenderer, timeout: 50})

      assert_raise RuntimeError, ~r/QuickBEAM SSR render failed/, fn ->
        QuickBEAMRenderer.render("Spin", %{}, %{})
      end
    end
  end
end
